// Small CAD files for the tests, made with the kernel itself so that no
// downloaded model is needed. Not part of the service.

#include "margaya-geometry-kernel/cpp/kernel.h"
#include "margaya-geometry-kernel/src/lib.rs.h"

#include <BRepAlgoAPI_Cut.hxx>
#include <BRepAlgoAPI_Fuse.hxx>
#include <BRepBuilderAPI_MakeEdge.hxx>
#include <BRepPrimAPI_MakeBox.hxx>
#include <BRepPrimAPI_MakeCylinder.hxx>
#include <BRepTools.hxx>
#include <BRep_Builder.hxx>
#include <BRepBuilderAPI_Transform.hxx>
#include <IGESCAFControl_Writer.hxx>
#include <Interface_Static.hxx>
#include <Message.hxx>
#include <Message_Messenger.hxx>
#include <STEPCAFControl_Controller.hxx>
#include <STEPCAFControl_Writer.hxx>
#include <TCollection_HAsciiString.hxx>
#include <TDataStd_Name.hxx>
#include <TDocStd_Document.hxx>
#include <TopExp_Explorer.hxx>
#include <TopoDS.hxx>
#include <TopoDS_Compound.hxx>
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
#include <gp_Ax2.hxx>

#include <cmath>
#include <fstream>
#include <iterator>
#include <map>

namespace margaya {

namespace {

gp_Trsf at(double x, double y, double z) {
  gp_Trsf move;
  move.SetTranslation(gp_Vec(x, y, z));
  return move;
}

TopoDS_Shape cylinder(double x, double y, double z, double radius, double height) {
  return BRepPrimAPI_MakeCylinder(gp_Ax2(gp_Pnt(x, y, z), gp::DZ()), radius, height).Shape();
}

struct Drawing {
  Handle(TDocStd_Document) document;
  Handle(XCAFDoc_ShapeTool) shapes;
  Handle(XCAFDoc_ColorTool) colours;

  Drawing() {
    XCAFApp_Application::GetApplication()->NewDocument("MDTV-XCAF", document);
    shapes = XCAFDoc_DocumentTool::ShapeTool(document->Main());
    colours = XCAFDoc_DocumentTool::ColorTool(document->Main());
  }

  TDF_Label part(const TopoDS_Shape& shape, const char* name) {
    const TDF_Label label = shapes->AddShape(shape, false);
    TDataStd_Name::Set(label, TCollection_ExtendedString(name, true));
    return label;
  }

  TDF_Label assembly(const char* name) {
    const TDF_Label label = shapes->NewShape();
    TDataStd_Name::Set(label, TCollection_ExtendedString(name, true));
    return label;
  }

  TDF_Label use(const TDF_Label& assembly, const TDF_Label& part, const gp_Trsf& place) {
    return shapes->AddComponent(assembly, part, TopLoc_Location(place));
  }

  void write_step(const std::string& path, const char* unit = "MM") {
    shapes->UpdateAssemblies();
    STEPCAFControl_Controller::Init();
    Interface_Static::SetCVal("write.step.unit", unit);
    // AP242, the version that can carry dimensions.
    Interface_Static::SetCVal("write.step.schema", "AP242DIS");
    STEPCAFControl_Writer writer;
    writer.SetColorMode(true);
    writer.SetNameMode(true);
    writer.SetDimTolMode(true);
    if (!writer.Transfer(document, STEPControl_AsIs) ||
        writer.Write(path.c_str()) != IFSelect_RetDone) {
      throw std::runtime_error("The sample could not be written.");
    }
  }
};

// The writer links every drawn text to a meaning and writes the fit grade
// one too high. Cutting the link leaves the text as a plain note, as other
// programs write notes, and the grade is set back.
void without_link(const std::string& path) {
  std::ifstream in(path, std::ios::binary);
  std::string text((std::istreambuf_iterator<char>(in)), std::istreambuf_iterator<char>());
  in.close();
  const size_t link = text.find("DRAUGHTING_MODEL_ITEM_ASSOCIATION");
  const size_t fit = text.find("'hole','9'");
  if (link == std::string::npos || fit == std::string::npos) {
    throw std::runtime_error("The sample is not as expected.");
  }
  text.replace(fit, 10, "'hole','7'");
  const size_t start = text.rfind(';', link) + 1;
  const size_t end = text.find(';', link) + 1;
  text.erase(start, end - start);
  std::ofstream(path, std::ios::binary | std::ios::trunc) << text;
}

// A plate of 100 x 60 x 10 with four holes of 10, four bolts through them and
// a cover on top. The bolt: a shaft of 9 x 25 and a head of 16 x 6.
void bracket(Drawing& out) {
  TopoDS_Shape plate = BRepPrimAPI_MakeBox(100.0, 60.0, 10.0).Shape();
  const double places[4][2] = {{15, 15}, {85, 15}, {15, 45}, {85, 45}};
  for (const auto& place : places) {
    plate = BRepAlgoAPI_Cut(plate, cylinder(place[0], place[1], -1, 5, 12)).Shape();
  }
  const TopoDS_Shape bolt =
      BRepAlgoAPI_Fuse(cylinder(0, 0, 0, 8, 6), cylinder(0, 0, 6, 4.5, 25)).Shape();
  const TDF_Label root = out.assembly("Bracket assembly");
  const TDF_Label plate_part = out.part(plate, "Plate");
  const TDF_Label bolts = out.assembly("Fasteners");
  const TDF_Label bolt_part = out.part(bolt, "Bolt M9 x 25 Größe");
  const TDF_Label cover = out.part(BRepPrimAPI_MakeBox(40.0, 30.0, 5.0).Shape(), "Cover");
  out.colours->SetColor(plate_part, Quantity_Color(0.05, 0.25, 0.6, Quantity_TOC_RGB),
                        XCAFDoc_ColorSurf);
  out.colours->SetColor(bolt_part, Quantity_Color(0.6, 0.6, 0.62, Quantity_TOC_RGB),
                        XCAFDoc_ColorSurf);
  out.colours->SetColor(cover, Quantity_Color(0.8, 0.3, 0.02, Quantity_TOC_RGB),
                        XCAFDoc_ColorSurf);
  // One face of the cover in its own colour.
  for (TopExp_Explorer face(out.shapes->GetShape(cover), TopAbs_FACE); face.More(); face.Next()) {
    TDF_Label painted;
    if (out.shapes->AddSubShape(cover, face.Current(), painted)) {
      out.colours->SetColor(painted, Quantity_Color(0.0, 0.5, 0.1, Quantity_TOC_RGB),
                            XCAFDoc_ColorSurf);
    }
    break;
  }
  out.use(root, plate_part, at(0, 0, 0));
  out.use(root, bolts, at(0, 0, 10));
  // The heads lie on the plate: turned half round, then moved.
  gp_Trsf over;
  over.SetRotation(gp_Ax1(gp::Origin(), gp::DX()), M_PI);
  for (const auto& place : places) {
    out.use(bolts, bolt_part, at(place[0], place[1], 6) * over);
  }
  out.use(root, cover, at(30, 15, 10));
}

TDF_Label face_of(Drawing& out, const TDF_Label& part, int number) {
  TopExp_Explorer face(out.shapes->GetShape(part), TopAbs_FACE);
  for (int step = 0; step < number && face.More(); ++step) face.Next();
  TDF_Label label;
  if (!out.shapes->FindSubShape(part, face.Current(), label)) {
    label = out.shapes->AddSubShape(part, face.Current());
  }
  return label;
}

// A block with dimensions, tolerances, two datums and a note.
void dimensioned(Drawing& out) {
  const TopoDS_Shape block =
      BRepAlgoAPI_Cut(BRepPrimAPI_MakeBox(100.0, 50.0, 20.0).Shape(), cylinder(50, 25, -1, 5, 22))
          .Shape();
  const TDF_Label part = out.part(block, "Gauge block");
  const Handle(XCAFDoc_DimTolTool) tool =
      XCAFDoc_DocumentTool::DimTolTool(out.document->Main());

  const auto dimension = [&](XCAFDimTolObjects_DimensionType type, double value, int first,
                             int second, auto change) {
    const TDF_Label label = tool->AddDimension();
    if (second < 0) {
      tool->SetDimension(face_of(out, part, first), label);
    } else {
      tool->SetDimension(face_of(out, part, first), face_of(out, part, second), label);
    }
    Handle(XCAFDoc_Dimension) attribute = XCAFDoc_Dimension::Set(label);
    Handle(XCAFDimTolObjects_DimensionObject) object = new XCAFDimTolObjects_DimensionObject();
    object->SetType(type);
    object->SetValue(value);
    change(object);
    attribute->SetObject(object);
  };
  using Object = Handle(XCAFDimTolObjects_DimensionObject);
  dimension(XCAFDimTolObjects_DimensionType_Location_LinearDistance, 100, 0, 1, [](Object& of) {
    of->SetUpperTolValue(0.1);
    of->SetLowerTolValue(0.2);
  });
  int hole = 0;
  {
    int number = 0;
    for (TopExp_Explorer face(block, TopAbs_FACE); face.More(); face.Next(), ++number) {
      TopoDS_Shape found = face.Current();
      double low, high, first, last;
      BRepTools::UVBounds(TopoDS::Face(found), low, high, first, last);
      if (std::abs(high - low - 2 * M_PI) < 1e-6) hole = number;
    }
  }
  dimension(XCAFDimTolObjects_DimensionType_Size_Diameter, 10, hole, -1, [](Object& of) {
    of->SetClassOfTolerance(true, XCAFDimTolObjects_DimensionFormVariance_H,
                            XCAFDimTolObjects_DimensionGrade_IT7);
  });
  dimension(XCAFDimTolObjects_DimensionType_Location_Angular, M_PI / 2, 0, 2, [](Object&) {});

  const auto datum = [&](const char* letter, int face) {
    const TDF_Label label = tool->AddDatum();
    TDF_LabelSequence faces;
    faces.Append(face_of(out, part, face));
    tool->SetDatum(faces, label);
    Handle(XCAFDoc_Datum) attribute = XCAFDoc_Datum::Set(label);
    Handle(XCAFDimTolObjects_DatumObject) object = new XCAFDimTolObjects_DatumObject();
    object->SetName(new TCollection_HAsciiString(letter));
    object->SetPosition(letter[0] - 'A' + 1);
    attribute->SetObject(object);
    return label;
  };
  const auto tolerance = [&](XCAFDimTolObjects_GeomToleranceType type, double value, int face,
                             bool round) {
    const TDF_Label label = tool->AddGeomTolerance();
    tool->SetGeomTolerance(face_of(out, part, face), label);
    Handle(XCAFDoc_GeomTolerance) attribute = XCAFDoc_GeomTolerance::Set(label);
    Handle(XCAFDimTolObjects_GeomToleranceObject) object =
        new XCAFDimTolObjects_GeomToleranceObject();
    object->SetType(type);
    object->SetValue(value);
    if (round) {
      object->SetTypeOfValue(XCAFDimTolObjects_GeomToleranceTypeValue_Diameter);
      object->SetMaterialRequirementModifier(XCAFDimTolObjects_GeomToleranceMatReqModif_M);
    }
    attribute->SetObject(object);
    return label;
  };
  tolerance(XCAFDimTolObjects_GeomToleranceType_Flatness, 0.05, 1, false);
  const TDF_Label place =
      tolerance(XCAFDimTolObjects_GeomToleranceType_Position, 0.1, hole, true);
  tool->SetDatumToGeomTol(datum("A", 0), place);
  tool->SetDatumToGeomTol(datum("B", 2), place);

  // A note is only drawn: text with a frame of its own.
  BRep_Builder builder;
  TopoDS_Compound frame;
  builder.MakeCompound(frame);
  const gp_Pnt corners[] = {{0, 0, 40}, {30, 0, 40}, {30, 5, 40}, {0, 5, 40}};
  for (int side = 0; side < 4; ++side) {
    builder.Add(frame, BRepBuilderAPI_MakeEdge(corners[side], corners[(side + 1) % 4]).Edge());
  }
  const TDF_Label note = tool->AddDimension();
  tool->SetDimension(face_of(out, part, 1), note);
  Handle(XCAFDoc_Dimension) attribute = XCAFDoc_Dimension::Set(note);
  Object object = new XCAFDimTolObjects_DimensionObject();
  object->SetType(XCAFDimTolObjects_DimensionType_Size_Thickness);
  object->SetValue(20);
  object->SetPresentation(frame, new TCollection_HAsciiString("Break all sharp edges"));
  object->SetPlane(gp_Ax2(gp_Pnt(0, 0, 40), gp::DZ()));
  attribute->SetObject(object);
}

// Two blocks two millimetres into each other, a third that only touches, a
// pin of 10 in a hole of 10, and a wall sixty millimetres above the pin.
void overlap(Drawing& out) {
  const TDF_Label root = out.assembly("Overlap");
  const TDF_Label block = out.part(BRepPrimAPI_MakeBox(20.0, 20.0, 20.0).Shape(), "Block");
  const TDF_Label plate = out.part(
      BRepAlgoAPI_Cut(BRepPrimAPI_MakeBox(40.0, 40.0, 10.0).Shape(), cylinder(20, 20, -1, 5, 12))
          .Shape(),
      "Plate");
  const TDF_Label pin = out.part(cylinder(0, 0, 0, 5, 30), "Pin");
  const TDF_Label wall = out.part(BRepPrimAPI_MakeBox(40.0, 40.0, 2.0).Shape(), "Wall");
  out.use(root, block, at(0, 0, 0));
  out.use(root, block, at(18, 0, 0));
  out.use(root, block, at(38, 0, 0));
  out.use(root, plate, at(100, 0, 0));
  out.use(root, pin, at(120, 20, 0));
  out.use(root, wall, at(100, 0, 90));
}

// `side` x `side` holes in one plate: slow to read and to mesh.
TopoDS_Shape sieve(int side) {
  TopTools_ListOfShape plate, holes;
  plate.Append(BRepPrimAPI_MakeBox(side * 4.0, side * 4.0, 5.0).Shape());
  for (int row = 0; row < side; ++row) {
    for (int column = 0; column < side; ++column) {
      holes.Append(cylinder(column * 4 + 2, row * 4 + 2, -1, 1.2, 7));
    }
  }
  BRepAlgoAPI_Cut cut;
  cut.SetArguments(plate);
  cut.SetTools(holes);
  cut.SetRunParallel(true);
  cut.Build();
  return cut.Shape();
}

TopoDS_Shape block_with_hole() {
  return BRepAlgoAPI_Cut(BRepPrimAPI_MakeBox(40.0, 30.0, 10.0).Shape(),
                         cylinder(20, 15, -1, 5, 12))
      .Shape();
}

void write(const std::string& name, const std::string& path) {
  Drawing out;
  if (name == "bracket") {
    bracket(out);
    return out.write_step(path);
  }
  if (name == "bracket-inch") {
    bracket(out);
    return out.write_step(path, "INCH");
  }
  if (name == "dimensioned") {
    dimensioned(out);
    out.write_step(path);
    return without_link(path);
  }
  if (name == "overlap") {
    overlap(out);
    return out.write_step(path);
  }
  if (name == "sieve") {
    out.part(sieve(40), "Sieve");
    return out.write_step(path);
  }
  if (name == "bodies") {
    // Three bodies in one product, two of them the same.
    BRep_Builder builder;
    TopoDS_Compound all;
    builder.MakeCompound(all);
    const TopoDS_Shape one = BRepPrimAPI_MakeBox(10.0, 10.0, 10.0).Shape();
    builder.Add(all, one);
    builder.Add(all, one.Moved(TopLoc_Location(at(20, 0, 0))));
    builder.Add(all, cylinder(50, 5, 0, 5, 10));
    out.part(all, "Export");
    return out.write_step(path);
  }
  if (name == "many") {
    const TDF_Label root = out.assembly("Many");
    const TDF_Label block = out.part(BRepPrimAPI_MakeBox(2.0, 2.0, 2.0).Shape(), "Cube");
    for (int number = 0; number < 200; ++number) {
      out.use(root, block, at(number % 20 * 3, number / 20 * 3, 0));
    }
    return out.write_step(path);
  }
  if (name == "iges") {
    out.part(block_with_hole(), "Block");
    Interface_Static::SetCVal("write.iges.unit", "MM");
    // As a solid; the usual way writes loose faces.
    Interface_Static::SetIVal("write.iges.brep.mode", 1);
    IGESCAFControl_Writer writer;
    writer.Transfer(out.document);
    writer.ComputeModel();
    if (!writer.Write(path.c_str())) throw std::runtime_error("The sample was not written.");
    return;
  }
  if (name == "brep") {
    BRepTools::Write(block_with_hole(), path.c_str());
    return;
  }
  throw std::runtime_error("There is no such sample.");
}

}  // namespace

void write_sample(rust::Str name, rust::Str path) {
  try {
    Message::DefaultMessenger()->ChangePrinters().Clear();
    write(std::string(name), std::string(path));
  } catch (...) {
    rethrow();
  }
}

}  // namespace margaya
