// Reads a CAD file with OpenCASCADE into plain lists: the nodes of its tree,
// one mesh per different part, and the dimensions written on them.

#include "margaya-geometry-kernel/cpp/kernel.h"
#include "margaya-geometry-kernel/src/lib.rs.h"

#include <BRepBndLib.hxx>
#include <BRepBuilderAPI_Sewing.hxx>
#include <BRepGProp.hxx>
#include <BRepLib_ToolTriangulatedShape.hxx>
#include <BRepMesh_IncrementalMesh.hxx>
#include <BRepTools.hxx>
#include <BRep_Builder.hxx>
#include <BRep_Tool.hxx>
#include <Bnd_Box.hxx>
#include <GProp_GProps.hxx>
#include <IGESCAFControl_Reader.hxx>
#include <Interface_Static.hxx>
#include <Message.hxx>
#include <Message_Messenger.hxx>
#include <Message_ProgressIndicator.hxx>
#include <OSD_ThreadPool.hxx>
#include <Poly_PolygonOnTriangulation.hxx>
#include <Poly_Triangulation.hxx>
#include <Quantity_ColorRGBA.hxx>
#include <STEPCAFControl_Controller.hxx>
#include <STEPCAFControl_Reader.hxx>
#include <Standard_Failure.hxx>
#include <Standard_OutOfMemory.hxx>
#include <Standard_Version.hxx>
#include <TColStd_SequenceOfAsciiString.hxx>
#include <TCollection_HAsciiString.hxx>
#include <TDF_ChildIterator.hxx>
#include <TDF_LabelSequence.hxx>
#include <TDataStd_Name.hxx>
#include <TDocStd_Document.hxx>
#include <TopExp.hxx>
#include <TopExp_Explorer.hxx>
#include <TopTools_IndexedMapOfShape.hxx>
#include <TopTools_ShapeMapHasher.hxx>
#include <TopoDS.hxx>
#include <XCAFApp_Application.hxx>
#include <XCAFDimTolObjects_DatumObject.hxx>
#include <XCAFDimTolObjects_DimensionObject.hxx>
#include <XCAFDimTolObjects_GeomToleranceObject.hxx>
#include <XCAFDoc_ColorTool.hxx>
#include <XCAFDoc_Datum.hxx>
#include <XCAFDoc_DimTolTool.hxx>
#include <XCAFDoc_Dimension.hxx>
#include <XCAFDoc_DocumentTool.hxx>
#include <XCAFDoc_GeomTolerance.hxx>
#include <XCAFDoc_ShapeTool.hxx>

#include <algorithm>
#include <array>
#include <chrono>
#include <cmath>
#include <limits>
#include <new>
#include <vector>

namespace margaya {

Refused::Refused(const char* code, const std::string& message)
    : std::runtime_error(std::string(code) + "|" + message) {}

void rethrow() {
  try {
    throw;
  } catch (const std::bad_alloc&) {
    throw Refused("memory_limit", "The model needs more memory than one job may use.");
  } catch (const std::exception&) {
    throw;
  } catch (const Standard_OutOfMemory&) {
    throw Refused("memory_limit", "The model needs more memory than one job may use.");
  } catch (const Standard_Failure&) {
    // The kernel's own text can quote the file, so it is not passed on.
    throw Refused("unreadable", "The CAD kernel could not read this file.");
  }
}

rust::String kernel_version() { return rust::String(OCC_VERSION_COMPLETE); }

namespace {

using Clock = std::chrono::steady_clock;

uint64_t since(Clock::time_point start) {
  return std::chrono::duration_cast<std::chrono::milliseconds>(Clock::now() - start).count();
}

// Stops the kernel at a point in time. It looks between two faces.
class Deadline : public Message_ProgressIndicator {
 public:
  explicit Deadline(double seconds)
      : end_(Clock::now() + std::chrono::duration_cast<Clock::duration>(
                                std::chrono::duration<double>(std::max(seconds, 0.0)))) {}
  bool passed() const { return Clock::now() > end_; }

 protected:
  Standard_Boolean UserBreak() override { return passed(); }
  void Show(const Message_ProgressScope&, const Standard_Boolean) override {}

 private:
  Clock::time_point end_;
};

struct Colour {
  bool known = false;
  std::array<float, 4> rgba{0, 0, 0, 1};
  bool operator==(const Colour& other) const {
    return known == other.known && (!known || rgba == other.rgba);
  }
};

rust::String text_of(const TCollection_ExtendedString& name) {
  std::vector<char> bytes(static_cast<size_t>(name.LengthOfCString()) + 1);
  Standard_PCharacter start = bytes.data();
  const Standard_Integer length = name.ToUTF8CString(start);
  return rust::String::lossy(bytes.data(), static_cast<size_t>(std::max(length, 0)));
}

rust::String text_of(const Handle(TCollection_HAsciiString) & text) {
  if (text.IsNull()) return rust::String();
  return rust::String::lossy(text->ToCString(), static_cast<size_t>(text->Length()));
}

rust::String name_of(const TDF_Label& label) {
  Handle(TDataStd_Name) name;
  if (label.IsNull() || !label.FindAttribute(TDataStd_Name::GetID(), name)) return rust::String();
  return text_of(name->Get());
}

std::array<double, 16> matrix_of(const TopLoc_Location& place) {
  const gp_Trsf move = place.Transformation();
  std::array<double, 16> out{0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1};
  for (int column = 0; column < 4; ++column) {
    for (int row = 0; row < 3; ++row) out[column * 4 + row] = move.Value(row + 1, column + 1);
  }
  return out;
}

class Reader {
 public:
  Reader(const ReadOptions& options, RawModel& model) : options_(options), model_(model) {
    XCAFApp_Application::GetApplication()->NewDocument("MDTV-XCAF", document_);
    shapes_ = XCAFDoc_DocumentTool::ShapeTool(document_->Main());
    colours_ = XCAFDoc_DocumentTool::ColorTool(document_->Main());
    end_ = Clock::now() + std::chrono::duration_cast<Clock::duration>(
                              std::chrono::duration<double>(options.seconds));
  }

  void open(const std::string& path, Format format) {
    const Clock::time_point start = Clock::now();
    if (format == Format::Step) {
      open_step(path);
    } else if (format == Format::Iges) {
      open_iges(path);
    } else {
      open_brep(path);
    }
    model_.read_ms = since(start);
  }

  void walk() {
    const Clock::time_point start = Clock::now();
    TDF_LabelSequence roots;
    shapes_->GetFreeShapes(roots);
    if (roots.IsEmpty()) throw Refused("empty", "The file has no shapes.");
    int64_t parent = -1;
    if (roots.Length() > 1) parent = add_node(-1, rust::String(), TopLoc_Location(), Colour());
    for (const TDF_Label& root : roots) {
      visit(root, TDF_Label(), TopLoc_Location(), parent, Colour(), 0);
    }
    model_.mesh_ms = since(start);
  }

  void read_dimensions();

 private:
  void transferred(bool done) const {
    if (done) return;
    if (Clock::now() > end_) throw Refused("time_limit", "Reading the file took too long.");
    throw Refused("unreadable", "The CAD kernel found no shape it can read in this file.");
  }

  void open_step(const std::string& path) {
    STEPCAFControl_Controller::Init();
    Interface_Static::SetCVal("xstep.cascade.unit", "MM");
    STEPCAFControl_Reader reader;
    reader.SetColorMode(true);
    reader.SetNameMode(true);
    reader.SetLayerMode(false);
    reader.SetPropsMode(false);
    reader.SetGDTMode(options_.pmi);
    if (reader.ReadFile(path.c_str()) != IFSelect_RetDone) {
      throw Refused("unreadable", "The STEP file is damaged or not complete.");
    }
    TColStd_SequenceOfAsciiString lengths, angles, solid_angles;
    reader.ChangeReader().FileUnits(lengths, angles, solid_angles);
    if (!lengths.IsEmpty()) {
      const TCollection_AsciiString& unit = lengths.First();
      model_.source_unit =
          rust::String::lossy(unit.ToCString(), static_cast<size_t>(unit.Length()));
    }
    Handle(Deadline) deadline = new Deadline(options_.seconds);
    transferred(reader.Transfer(document_, deadline->Start()));
  }

  void open_iges(const std::string& path) {
    Interface_Static::SetCVal("xstep.cascade.unit", "MM");
    IGESCAFControl_Reader reader;
    // Hidden and helper entities are not part of the model.
    reader.SetReadVisible(true);
    if (reader.ReadFile(path.c_str()) != IFSelect_RetDone) {
      throw Refused("unreadable", "The IGES file is damaged or not complete.");
    }
    Handle(Deadline) deadline = new Deadline(options_.seconds);
    transferred(reader.Transfer(document_, deadline->Start()));
  }

  void open_brep(const std::string& path) {
    TopoDS_Shape shape;
    BRep_Builder builder;
    if (!BRepTools::Read(shape, path.c_str(), builder) || shape.IsNull()) {
      throw Refused("unreadable", "The BREP file is damaged or not complete.");
    }
    shapes_->AddShape(shape, false);
  }

  int64_t add_node(int64_t parent, rust::String name, const TopLoc_Location& place,
                   const Colour& colour, int64_t shape = -1) {
    // Assemblies cost memory too, so an endless tree of them ends here.
    if (model_.nodes.size() > options_.max_parts * 4 + 1000) {
      throw Refused("too_many_parts", "The model has more parts than one job may have.");
    }
    RawNode node;
    node.parent = parent;
    node.name = std::move(name);
    node.matrix = matrix_of(place);
    node.has_colour = colour.known;
    node.colour = colour.rgba;
    node.shape = shape;
    model_.nodes.push_back(std::move(node));
    return static_cast<int64_t>(model_.nodes.size()) - 1;
  }

  Colour colour_of(const TDF_Label& label) const {
    Colour out;
    if (label.IsNull()) return out;
    Quantity_ColorRGBA colour;
    if (colours_->GetColor(label, XCAFDoc_ColorSurf, colour) ||
        colours_->GetColor(label, XCAFDoc_ColorGen, colour)) {
      const Quantity_Color& rgb = colour.GetRGB();
      out.known = true;
      out.rgba = {static_cast<float>(rgb.Red()), static_cast<float>(rgb.Green()),
                  static_cast<float>(rgb.Blue()), colour.Alpha()};
    }
    return out;
  }

  // `label` is a product; `use` is the place where an assembly uses it.
  void visit(const TDF_Label& label, const TDF_Label& use, const TopLoc_Location& place,
             int64_t parent, const Colour& above, int depth) {
    if (depth > 100) throw Refused("unreadable", "The assembly tree has no end.");
    // A colour given to a use, or to an assembly, wins over the part's own.
    Colour colour = above;
    if (!colour.known) colour = colour_of(use);
    rust::String name = name_of(label);
    if (name.empty()) name = name_of(use);

    if (shapes_->IsAssembly(label)) {
      if (!colour.known) colour = colour_of(label);
      const int64_t own = add_node(parent, std::move(name), place, Colour());
      TDF_LabelSequence uses;
      shapes_->GetComponents(label, uses, false);
      for (const TDF_Label& child : uses) {
        TDF_Label product;
        if (!shapes_->GetReferredShape(child, product)) continue;
        visit(product, child, shapes_->GetLocation(child), own, colour, depth + 1);
      }
      return;
    }

    const TopoDS_Shape shape = shapes_->GetShape(label);
    if (shape.IsNull()) return;
    if (parent < 0 && split_bodies(label, shape, name)) return;
    const int64_t index = shape_index(label, shape.Located(TopLoc_Location()));
    // Lines and points alone are not a part.
    if (index < 0) return;
    if (!colour.known) colour = colour_of(label);
    add_node(parent, std::move(name), place * shape.Location(), colour, index);
    if (++parts_ > options_.max_parts) {
      throw Refused("too_many_parts", "The model has more parts than one job may have.");
    }
  }

  // A file with one product that holds several solids has lost its tree:
  // its solids become the parts, so there is something to pick.
  bool split_bodies(const TDF_Label& label, const TopoDS_Shape& shape, const rust::String& name) {
    std::vector<TopoDS_Shape> solids;
    TopTools_IndexedMapOfShape inside;
    for (TopExp_Explorer at(shape, TopAbs_SOLID); at.More(); at.Next()) {
      solids.push_back(at.Current());
      TopExp::MapShapes(at.Current(), TopAbs_FACE, inside);
    }
    TopTools_IndexedMapOfShape faces;
    TopExp::MapShapes(shape, TopAbs_FACE, faces);
    // Loose faces would vanish, so such a part stays whole.
    if (solids.size() < 2 || inside.Extent() != faces.Extent()) return false;
    if (solids.size() > options_.max_parts) {
      throw Refused("too_many_parts", "The model has more parts than one job may have.");
    }
    const int64_t root = add_node(-1, name, TopLoc_Location(), Colour());
    const Colour own = colour_of(label);
    const FaceColours painted = painted_faces(label);
    for (const TopoDS_Shape& solid : solids) {
      const TopoDS_Shape body = solid.Located(TopLoc_Location());
      int64_t index = -1;
      for (const auto& [known, at] : bodies_) {
        if (known.IsPartner(body)) index = at;
      }
      if (index < 0) {
        TDF_Label part;
        rust::String body_name;
        if (shapes_->FindSubShape(label, solid, part)) body_name = name_of(part);
        index = add_shape(body, painted);
        bodies_.emplace_back(body, index);
        body_names_.push_back(body_name);
      }
      if (index < 0) continue;
      rust::String title;
      for (size_t at = 0; at < bodies_.size(); ++at) {
        if (bodies_[at].second == index) title = body_names_[at];
      }
      add_node(root, std::move(title), solid.Location(), own, index);
      ++parts_;
    }
    whole_ = label;
    return true;
  }

  using FaceColours = NCollection_DataMap<TopoDS_Shape, Colour, TopTools_ShapeMapHasher>;

  // Colours given to single faces, or to a body inside the part.
  FaceColours painted_faces(const TDF_Label& label) const {
    FaceColours out;
    TDF_LabelSequence inside;
    shapes_->GetSubShapes(label, inside);
    for (const bool faces : {false, true}) {
      for (const TDF_Label& part : inside) {
        const TopoDS_Shape shape = shapes_->GetShape(part);
        if (shape.IsNull() || (shape.ShapeType() == TopAbs_FACE) != faces) continue;
        const Colour colour = colour_of(part);
        if (!colour.known) continue;
        for (TopExp_Explorer at(shape, TopAbs_FACE); at.More(); at.Next()) {
          out.Bind(at.Current(), colour);
        }
      }
    }
    return out;
  }

  int64_t shape_index(const TDF_Label& label, const TopoDS_Shape& shape) {
    if (const int64_t* known = known_.Seek(label)) return *known;
    const int64_t index = add_shape(shape, painted_faces(label));
    known_.Bind(label, index);
    return index;
  }

  int64_t add_shape(const TopoDS_Shape& shape, const FaceColours& painted) {
    TopTools_IndexedMapOfShape faces;
    TopExp::MapShapes(shape, TopAbs_FACE, faces);
    if (faces.IsEmpty()) return -1;
    RawShape out;
    measure(shape, faces.Extent(), out);
    Bnd_Box box;
    BRepBndLib::Add(shape, box, false);
    if (box.IsVoid()) return -1;
    box.SetGap(0.0);
    double low[3], high[3];
    box.Get(low[0], low[1], low[2], high[0], high[1], high[2]);
    for (int axis = 0; axis < 3; ++axis) {
      out.low[axis] = low[axis];
      out.high[axis] = high[axis];
    }
    const double diagonal = std::sqrt(box.SquareExtent());
    // A small part gets a finer mesh, or its round faces would look flat.
    out.sag = std::clamp(diagonal * 0.001, 0.002, options_.sag);
    mesh(shape, out);
    extract(shape, painted, out);
    out.boxed = out.indices.empty();
    triangles_ += out.indices.size() / 3;
    if (triangles_ > options_.max_triangles) {
      throw Refused("too_many_triangles", "The model has more triangles than one job may have.");
    }
    model_.shapes.push_back(std::move(out));
    return static_cast<int64_t>(model_.shapes.size()) - 1;
  }

  // Area, volume and numbers that tell this geometry from another. They come
  // from the exact surfaces, so they do not depend on the mesh.
  void measure(const TopoDS_Shape& shape, int faces, RawShape& out) const {
    GProp_GProps surface;
    BRepGProp::SurfaceProperties(shape, surface);
    out.area = std::abs(surface.Mass());
    double volume = 0;
    gp_XYZ weighted(0, 0, 0);
    bool closed = false;
    const auto add = [&](const TopoDS_Shape& body) {
      GProp_GProps inside;
      BRepGProp::VolumeProperties(body, inside);
      const double own = std::abs(inside.Mass());
      if (!std::isfinite(own) || own <= 0) return;
      closed = true;
      volume += own;
      weighted += inside.CentreOfMass().XYZ() * own;
    };
    for (TopExp_Explorer at(shape, TopAbs_SOLID); at.More(); at.Next()) add(at.Current());
    for (TopExp_Explorer at(shape, TopAbs_SHELL, TopAbs_SOLID); at.More(); at.Next()) {
      if (BRep_Tool::IsClosed(at.Current())) add(at.Current());
    }
    // IGES and some STEP files hold loose faces that close only once their
    // edges are joined. Joining is slow, so only small parts get it.
    if (!closed && faces > 0 && faces <= 2000) {
      Bnd_Box box;
      BRepBndLib::Add(shape, box);
      if (!box.IsVoid()) {
        BRepBuilderAPI_Sewing sewing(std::max(std::sqrt(box.SquareExtent()) * 1e-6, 1e-4));
        sewing.Add(shape);
        sewing.Perform();
        for (TopExp_Explorer at(sewing.SewedShape(), TopAbs_SHELL); at.More(); at.Next()) {
          if (BRep_Tool::IsClosed(at.Current())) add(at.Current());
        }
      }
    }
    out.has_volume = closed;
    out.volume = volume;
    const gp_XYZ centre = closed ? weighted / volume : surface.CentreOfMass().XYZ();
    out.centre = {centre.X(), centre.Y(), centre.Z()};

    TopTools_IndexedMapOfShape edges, corners;
    TopExp::MapShapes(shape, TopAbs_EDGE, edges);
    TopExp::MapShapes(shape, TopAbs_VERTEX, corners);
    const double size = std::sqrt(out.area);
    for (const double value :
         {double(faces), double(edges.Extent()), double(corners.Extent()), size, std::cbrt(volume),
          centre.X(), centre.Y(), centre.Z()}) {
      out.signature.push_back(value);
    }
    // How the surface is spread around its centre, as lengths. The mixed
    // values change sign when a part is mirrored.
    const gp_Mat spread = surface.MatrixOfInertia();
    if (size > 0) {
      for (int row = 1; row <= 3; ++row) {
        for (int column = row; column <= 3; ++column) {
          out.signature.push_back(spread.Value(row, column) / (out.area * size));
        }
      }
    }
  }

  void mesh(const TopoDS_Shape& shape, const RawShape& out) {
    // Never more than half of what is left, so one bad part does not take
    // the time of all others. Past it the part is shown as its box.
    const double left = std::chrono::duration<double>(end_ - Clock::now()).count();
    Handle(Deadline) deadline = new Deadline(std::min(options_.part_seconds, left / 2));
    if (deadline->passed()) return;
    IMeshTools_Parameters how;
    how.Deflection = out.sag;
    how.Angle = options_.angle;
    how.InParallel = true;
    // The usual way slows down with the square of the holes in one face.
    for (TopExp_Explorer face(shape, TopAbs_FACE); face.More(); face.Next()) {
      int loops = 0;
      for (TopExp_Explorer at(face.Current(), TopAbs_WIRE); at.More(); at.Next()) ++loops;
      if (loops > 64) how.MeshAlgo = IMeshTools_MeshAlgoType_Delabella;
    }
    BRepMesh_IncrementalMesh mesher;
    mesher.SetShape(shape);
    mesher.ChangeParameters() = how;
    bool failed = false;
    try {
      mesher.Perform(deadline->Start());
    } catch (const Standard_OutOfMemory&) {
      throw;
    } catch (const Standard_Failure&) {
      failed = true;
    }
    // A half-finished mesh has holes; the box is the honest picture.
    if (failed || deadline->passed()) BRepTools::Clean(shape);
  }

  void extract(const TopoDS_Shape& shape, const FaceColours& painted, RawShape& out) const {
    TopTools_IndexedMapOfShape drawn;
    Colour last;
    for (TopExp_Explorer at(shape, TopAbs_FACE); at.More(); at.Next()) {
      const TopoDS_Face& face = TopoDS::Face(at.Current());
      TopLoc_Location place;
      const Handle(Poly_Triangulation) mesh = BRep_Tool::Triangulation(face, place);
      if (mesh.IsNull() || mesh->NbTriangles() == 0) continue;
      BRepLib_ToolTriangulatedShape::ComputeNormals(face, mesh);
      const gp_Trsf move = place.Transformation();
      const bool turned = face.Orientation() == TopAbs_REVERSED;
      const uint32_t first = static_cast<uint32_t>(out.positions.size() / 3);
      for (int node = 1; node <= mesh->NbNodes(); ++node) {
        const gp_Pnt point = mesh->Node(node).Transformed(move);
        gp_Dir normal = mesh->Normal(node).Transformed(move);
        if (turned) normal.Reverse();
        for (const double value : {point.X(), point.Y(), point.Z()}) {
          out.positions.push_back(static_cast<float>(value));
        }
        for (const double value : {normal.X(), normal.Y(), normal.Z()}) {
          out.normals.push_back(static_cast<float>(value));
        }
      }
      const bool flip = turned != (move.IsNegative() == Standard_True);
      const uint64_t start = out.indices.size();
      for (int triangle = 1; triangle <= mesh->NbTriangles(); ++triangle) {
        int a, b, c;
        mesh->Triangle(triangle).Get(a, b, c);
        if (a == b || b == c || a == c) continue;
        if (flip) std::swap(b, c);
        for (const int corner : {a, b, c}) out.indices.push_back(first + uint32_t(corner) - 1);
      }
      const uint64_t count = out.indices.size() - start;
      if (count == 0) continue;
      const Colour* own = painted.Seek(face);
      const Colour colour = own ? *own : Colour();
      if (out.groups.empty() || !(colour == last)) {
        RawGroup group;
        group.has_colour = colour.known;
        group.colour = colour.rgba;
        group.first = start;
        group.count = 0;
        out.groups.push_back(group);
        last = colour;
      }
      out.groups.back().count += count;

      for (TopExp_Explorer side(face, TopAbs_EDGE); side.More(); side.Next()) {
        const TopoDS_Edge& edge = TopoDS::Edge(side.Current());
        // A seam is where a round face closes, not an edge a person sees.
        if (BRep_Tool::Degenerated(edge) || BRep_Tool::IsClosed(edge, face)) continue;
        if (drawn.Contains(edge)) continue;
        const Handle(Poly_PolygonOnTriangulation) line =
            BRep_Tool::PolygonOnTriangulation(edge, mesh, place);
        if (line.IsNull()) continue;
        drawn.Add(edge);
        for (int step = 1; step < line->NbNodes(); ++step) {
          out.lines.push_back(first + uint32_t(line->Node(step)) - 1);
          out.lines.push_back(first + uint32_t(line->Node(step + 1)) - 1);
        }
      }
    }
  }

  // The number of the part a dimension's label belongs to, or -1.
  int64_t owner_of(TDF_Label label) const {
    for (; !label.IsNull() && !label.IsRoot(); label = label.Father()) {
      if (const int64_t* known = known_.Seek(label)) return *known;
      TDF_Label product;
      if (shapes_->IsComponent(label) && shapes_->GetReferredShape(label, product)) {
        if (const int64_t* known = known_.Seek(product)) return *known;
      }
    }
    return -1;
  }

  void attach(const TDF_LabelSequence& first, const TDF_LabelSequence& second, RawPmi& out) const;
  void place_text(bool known, const gp_Pnt& point, RawPmi& out) const;

  const ReadOptions& options_;
  RawModel& model_;
  Handle(TDocStd_Document) document_;
  Handle(XCAFDoc_ShapeTool) shapes_;
  Handle(XCAFDoc_ColorTool) colours_;
  Clock::time_point end_;
  NCollection_DataMap<TDF_Label, int64_t> known_;
  std::vector<std::pair<TopoDS_Shape, int64_t>> bodies_;
  std::vector<rust::String> body_names_;
  TDF_Label whole_;
  uint64_t parts_ = 0;
  uint64_t triangles_ = 0;
};

// A point on the shape itself: the middle of the triangle nearest to the
// middle of the face, or of an edge's line.
bool point_on(const TopoDS_Shape& shape, gp_Pnt& out) {
  std::vector<gp_Pnt> points;
  for (TopExp_Explorer at(shape, TopAbs_FACE); at.More() && points.size() < 100000; at.Next()) {
    TopLoc_Location place;
    const Handle(Poly_Triangulation) mesh =
        BRep_Tool::Triangulation(TopoDS::Face(at.Current()), place);
    if (mesh.IsNull()) continue;
    for (int triangle = 1; triangle <= mesh->NbTriangles(); ++triangle) {
      int a, b, c;
      mesh->Triangle(triangle).Get(a, b, c);
      const gp_XYZ sum = mesh->Node(a).XYZ() + mesh->Node(b).XYZ() + mesh->Node(c).XYZ();
      points.push_back(gp_Pnt(sum / 3.0).Transformed(place.Transformation()));
    }
  }
  if (points.empty()) {
    for (TopExp_Explorer at(shape, TopAbs_VERTEX); at.More(); at.Next()) {
      points.push_back(BRep_Tool::Pnt(TopoDS::Vertex(at.Current())));
    }
  }
  if (points.empty()) return false;
  gp_XYZ middle(0, 0, 0);
  for (const gp_Pnt& point : points) middle += point.XYZ();
  middle /= double(points.size());
  out = *std::min_element(points.begin(), points.end(), [&](const gp_Pnt& a, const gp_Pnt& b) {
    return a.SquareDistance(gp_Pnt(middle)) < b.SquareDistance(gp_Pnt(middle));
  });
  return true;
}

void Reader::attach(const TDF_LabelSequence& first, const TDF_LabelSequence& second,
                    RawPmi& out) const {
  for (const TDF_LabelSequence* list : {&first, &second}) {
    for (const TDF_Label& label : *list) {
      const int64_t owner = owner_of(label);
      if (owner < 0) continue;
      if (std::find(out.shapes.begin(), out.shapes.end(), uint64_t(owner)) == out.shapes.end()) {
        out.shapes.push_back(uint64_t(owner));
      }
      gp_Pnt point;
      const TopoDS_Shape shape = shapes_->GetShape(label);
      // The place is in the first part's own coordinates.
      if (!out.has_position && !shape.IsNull() && uint64_t(owner) == out.shapes[0] &&
          point_on(shape, point)) {
        out.has_position = true;
        out.position = {point.X(), point.Y(), point.Z()};
      }
    }
  }
}

void Reader::place_text(bool known, const gp_Pnt& point, RawPmi& out) const {
  if (out.has_position || !known) return;
  out.has_position = true;
  out.position = {point.X(), point.Y(), point.Z()};
}

const char* type_of(XCAFDimTolObjects_DimensionType type) {
  switch (type) {
    case XCAFDimTolObjects_DimensionType_Location_Angular:
    case XCAFDimTolObjects_DimensionType_Size_Angular:
      return "angle";
    case XCAFDimTolObjects_DimensionType_Size_Diameter:
    case XCAFDimTolObjects_DimensionType_Size_SphericalDiameter:
    case XCAFDimTolObjects_DimensionType_Size_ToroidalMinorDiameter:
    case XCAFDimTolObjects_DimensionType_Size_ToroidalMajorDiameter:
    case XCAFDimTolObjects_DimensionType_Size_ToroidalHighMajorDiameter:
    case XCAFDimTolObjects_DimensionType_Size_ToroidalLowMajorDiameter:
      return "diameter";
    case XCAFDimTolObjects_DimensionType_Size_Radius:
    case XCAFDimTolObjects_DimensionType_Size_SphericalRadius:
    case XCAFDimTolObjects_DimensionType_Size_ToroidalMinorRadius:
    case XCAFDimTolObjects_DimensionType_Size_ToroidalMajorRadius:
    case XCAFDimTolObjects_DimensionType_Size_ToroidalHighMajorRadius:
    case XCAFDimTolObjects_DimensionType_Size_ToroidalLowMajorRadius:
      return "radius";
    case XCAFDimTolObjects_DimensionType_Size_CurveLength:
    case XCAFDimTolObjects_DimensionType_Location_CurvedDistance:
      return "length";
    case XCAFDimTolObjects_DimensionType_Size_Thickness:
      return "thickness";
    case XCAFDimTolObjects_DimensionType_Location_None:
    case XCAFDimTolObjects_DimensionType_Location_Oriented:
    case XCAFDimTolObjects_DimensionType_Location_WithPath:
    case XCAFDimTolObjects_DimensionType_Size_WithPath:
    case XCAFDimTolObjects_DimensionType_CommonLabel:
    case XCAFDimTolObjects_DimensionType_DimensionPresentation:
      return "other";
    default:
      return "linear";
  }
}

const char* type_of(XCAFDimTolObjects_GeomToleranceType type) {
  switch (type) {
    case XCAFDimTolObjects_GeomToleranceType_Angularity: return "angularity";
    case XCAFDimTolObjects_GeomToleranceType_CircularRunout: return "circular_runout";
    case XCAFDimTolObjects_GeomToleranceType_CircularityOrRoundness: return "roundness";
    case XCAFDimTolObjects_GeomToleranceType_Coaxiality: return "coaxiality";
    case XCAFDimTolObjects_GeomToleranceType_Concentricity: return "concentricity";
    case XCAFDimTolObjects_GeomToleranceType_Cylindricity: return "cylindricity";
    case XCAFDimTolObjects_GeomToleranceType_Flatness: return "flatness";
    case XCAFDimTolObjects_GeomToleranceType_Parallelism: return "parallelism";
    case XCAFDimTolObjects_GeomToleranceType_Perpendicularity: return "perpendicularity";
    case XCAFDimTolObjects_GeomToleranceType_Position: return "position";
    case XCAFDimTolObjects_GeomToleranceType_ProfileOfLine: return "line_profile";
    case XCAFDimTolObjects_GeomToleranceType_ProfileOfSurface: return "surface_profile";
    case XCAFDimTolObjects_GeomToleranceType_Straightness: return "straightness";
    case XCAFDimTolObjects_GeomToleranceType_Symmetry: return "symmetry";
    case XCAFDimTolObjects_GeomToleranceType_TotalRunout: return "total_runout";
    default: return "other";
  }
}

const char* modifier_of(XCAFDimTolObjects_GeomToleranceModif modifier) {
  switch (modifier) {
    case XCAFDimTolObjects_GeomToleranceModif_Common_Zone: return "common_zone";
    case XCAFDimTolObjects_GeomToleranceModif_Free_State: return "free_state";
    case XCAFDimTolObjects_GeomToleranceModif_Least_Material_Requirement: return "least_material";
    case XCAFDimTolObjects_GeomToleranceModif_Maximum_Material_Requirement:
      return "maximum_material";
    case XCAFDimTolObjects_GeomToleranceModif_Reciprocity_Requirement: return "reciprocity";
    case XCAFDimTolObjects_GeomToleranceModif_Separate_Requirement: return "separate_requirement";
    case XCAFDimTolObjects_GeomToleranceModif_Statistical_Tolerance: return "statistical";
    case XCAFDimTolObjects_GeomToleranceModif_Tangent_Plane: return "tangent_plane";
    case XCAFDimTolObjects_GeomToleranceModif_All_Around: return "all_around";
    case XCAFDimTolObjects_GeomToleranceModif_All_Over: return "all_over";
    default: return nullptr;
  }
}

const char* modifier_of(XCAFDimTolObjects_DimensionModif modifier) {
  switch (modifier) {
    case XCAFDimTolObjects_DimensionModif_ControlledRadius: return "controlled_radius";
    case XCAFDimTolObjects_DimensionModif_Square: return "square";
    case XCAFDimTolObjects_DimensionModif_StatisticalTolerance: return "statistical";
    case XCAFDimTolObjects_DimensionModif_ContinuousFeature: return "continuous_feature";
    case XCAFDimTolObjects_DimensionModif_FreeStateCondition: return "free_state";
    case XCAFDimTolObjects_DimensionModif_TwoPointSize: return "two_point_size";
    case XCAFDimTolObjects_DimensionModif_Between: return "between";
    default: return nullptr;
  }
}

// The letters of the fit classes and the grades, in the kernel's order.
std::string fit_of(bool hole, int variance, int grade) {
  static const char* const letters[] = {"",  "a", "b", "c", "cd", "d", "e", "ef", "f",  "fg",
                                        "g", "h", "js", "j", "k",  "m", "n", "p",  "r",  "s",
                                        "t", "u", "v", "x", "y",  "z", "za", "zb", "zc"};
  if (variance <= 0 || variance >= int(std::size(letters))) return std::string();
  std::string out = letters[variance];
  if (hole) {
    for (char& letter : out) letter = char(letter - 'a' + 'A');
  }
  return "fit:" + out + (grade == 0 ? "01" : std::to_string(grade - 1));
}

void Reader::read_dimensions() {
  if (!whole_.IsNull() && !bodies_.empty()) known_.Bind(whole_, bodies_.front().second);
  const Handle(XCAFDoc_DimTolTool) tool = XCAFDoc_DocumentTool::DimTolTool(document_->Main());

  TDF_LabelSequence labels;
  tool->GetDimensionLabels(labels);
  for (const TDF_Label& label : labels) {
    Handle(XCAFDoc_Dimension) attribute;
    if (!label.FindAttribute(XCAFDoc_Dimension::GetID(), attribute)) continue;
    const Handle(XCAFDimTolObjects_DimensionObject) read = attribute->GetObject();
    if (read.IsNull()) continue;
    RawPmi out{};
    const XCAFDimTolObjects_DimensionType type = read->GetType();
    const bool drawn = type == XCAFDimTolObjects_DimensionType_CommonLabel ||
                       type == XCAFDimTolObjects_DimensionType_DimensionPresentation;
    out.kind = drawn ? PmiKind::Note : PmiKind::Dimension;
    out.kind_of = drawn ? "note" : type_of(type);
    out.is_angle = !drawn && std::string(type_of(type)) == "angle";
    out.name = text_of(read->GetSemanticName());
    if (drawn) {
      // Names the kernel makes up itself start with "DGT:"; they are not text.
      const auto usable = [](const rust::String& text) {
        return !text.empty() && std::string(text).rfind("DGT:", 0) != 0;
      };
      std::vector<rust::String> texts{text_of(read->GetPresentationName())};
      for (int at = 0; at < read->NbDescriptions(); ++at) {
        texts.push_back(text_of(read->GetDescription(at)));
      }
      texts.push_back(out.name);
      out.name = rust::String();
      for (const rust::String& text : texts) {
        if (usable(text)) {
          out.name = text;
          break;
        }
      }
    } else if (read->IsDimWithRange()) {
      const double low = read->GetLowerBound(), high = read->GetUpperBound();
      out.has_nominal = out.has_limits = true;
      out.nominal = (low + high) / 2;
      out.upper = high - out.nominal;
      out.lower = low - out.nominal;
    } else if (!read->GetValues().IsNull() && read->GetValues()->Length() > 0) {
      out.has_nominal = true;
      out.nominal = read->GetValue();
      if (read->IsDimWithPlusMinusTolerance()) {
        out.has_limits = true;
        // The kernel gives both deviations without their sign.
        out.upper = std::abs(read->GetUpperTolValue());
        out.lower = -std::abs(read->GetLowerTolValue());
      }
    }
    Standard_Boolean hole = false;
    XCAFDimTolObjects_DimensionFormVariance variance;
    XCAFDimTolObjects_DimensionGrade grade;
    if (!drawn && read->GetClassOfTolerance(hole, variance, grade)) {
      const std::string fit = fit_of(hole, int(variance), int(grade));
      if (!fit.empty()) out.modifiers.push_back(rust::String(fit));
    }
    for (const XCAFDimTolObjects_DimensionModif& modifier : read->GetModifiers()) {
      if (const char* name = modifier_of(modifier)) out.modifiers.push_back(rust::String(name));
    }
    TDF_LabelSequence first, second;
    XCAFDoc_DimTolTool::GetRefShapeLabel(label, first, second);
    attach(first, second, out);
    place_text(read->HasTextPoint(), read->GetPointTextAttach(), out);
    if (drawn && !out.has_position && !read->GetPresentation().IsNull()) {
      Bnd_Box box;
      BRepBndLib::Add(read->GetPresentation(), box);
      if (!box.IsVoid()) place_text(true, gp_Pnt((box.CornerMin().XYZ() + box.CornerMax().XYZ()) / 2), out);
    }
    model_.pmi.push_back(std::move(out));
  }

  labels.Clear();
  tool->GetGeomToleranceLabels(labels);
  for (const TDF_Label& label : labels) {
    Handle(XCAFDoc_GeomTolerance) attribute;
    if (!label.FindAttribute(XCAFDoc_GeomTolerance::GetID(), attribute)) continue;
    const Handle(XCAFDimTolObjects_GeomToleranceObject) read = attribute->GetObject();
    if (read.IsNull()) continue;
    RawPmi out{};
    out.kind = PmiKind::Tolerance;
    out.kind_of = type_of(read->GetType());
    out.name = text_of(read->GetSemanticName());
    out.has_nominal = out.has_limits = true;
    out.upper = read->GetValue();
    out.round_zone = read->GetTypeOfValue() != XCAFDimTolObjects_GeomToleranceTypeValue_None;
    if (read->GetMaterialRequirementModifier() == XCAFDimTolObjects_GeomToleranceMatReqModif_M) {
      out.modifiers.push_back("maximum_material");
    }
    if (read->GetMaterialRequirementModifier() == XCAFDimTolObjects_GeomToleranceMatReqModif_L) {
      out.modifiers.push_back("least_material");
    }
    for (const XCAFDimTolObjects_GeomToleranceModif& modifier : read->GetModifiers()) {
      if (const char* name = modifier_of(modifier)) out.modifiers.push_back(rust::String(name));
    }
    std::vector<std::pair<int, std::string>> datums;
    TDF_LabelSequence used;
    XCAFDoc_DimTolTool::GetDatumWithObjectOfTolerLabels(label, used);
    for (const TDF_Label& datum : used) {
      Handle(XCAFDoc_Datum) own;
      if (!datum.FindAttribute(XCAFDoc_Datum::GetID(), own)) continue;
      const Handle(XCAFDimTolObjects_DatumObject) object = own->GetObject();
      if (object.IsNull()) continue;
      datums.emplace_back(object->GetPosition(), std::string(text_of(object->GetName())));
    }
    std::stable_sort(datums.begin(), datums.end(),
                     [](const auto& a, const auto& b) { return a.first < b.first; });
    int last = std::numeric_limits<int>::min();
    std::vector<std::string> ordered;
    for (const auto& [position, letter] : datums) {
      // Two datums in one place make a common datum, written A-B.
      if (position == last && position > 0) {
        ordered.back() += "-" + letter;
      } else {
        ordered.push_back(letter);
      }
      last = position;
    }
    for (const std::string& letter : ordered) {
      out.datums.push_back(rust::String::lossy(letter.data(), letter.size()));
    }
    TDF_LabelSequence first, second;
    XCAFDoc_DimTolTool::GetRefShapeLabel(label, first, second);
    attach(first, second, out);
    place_text(read->HasPointText(), read->GetPointTextAttach(), out);
    model_.pmi.push_back(std::move(out));
  }

  labels.Clear();
  tool->GetDatumLabels(labels);
  for (const TDF_Label& label : labels) {
    Handle(XCAFDoc_Datum) attribute;
    if (!label.FindAttribute(XCAFDoc_Datum::GetID(), attribute)) continue;
    const Handle(XCAFDimTolObjects_DatumObject) read = attribute->GetObject();
    if (read.IsNull()) continue;
    RawPmi out{};
    out.kind = PmiKind::Datum;
    out.kind_of = read->IsDatumTarget() ? "datum_target" : "datum";
    out.name = text_of(read->GetSemanticName());
    out.datums.push_back(text_of(read->GetName()));
    TDF_LabelSequence first, second;
    XCAFDoc_DimTolTool::GetRefShapeLabel(label, first, second);
    attach(first, second, out);
    place_text(read->HasPointText(), read->GetPointTextAttach(), out);
    model_.pmi.push_back(std::move(out));
  }
}

}  // namespace

RawModel read_model(rust::Str path, Format format, const ReadOptions& options) {
  RawModel model{};
  try {
    // The kernel prints to the standard output, where nobody reads it.
    Message::DefaultMessenger()->ChangePrinters().Clear();
    OSD_ThreadPool::DefaultPool(options.threads)->Init(options.threads);
    Reader reader(options, model);
    reader.open(std::string(path), format);
    reader.walk();
    if (options.pmi && format == Format::Step) {
      try {
        reader.read_dimensions();
      } catch (const Standard_Failure&) {
        model.pmi.clear();
        model.pmi_failed = true;
      }
    }
  } catch (...) {
    rethrow();
  }
  return model;
}

}  // namespace margaya
