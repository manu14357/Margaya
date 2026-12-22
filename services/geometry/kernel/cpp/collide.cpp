// Finds where two meshes cross, with FCL.

#include "margaya-geometry-kernel/cpp/kernel.h"
#include "margaya-geometry-kernel/src/lib.rs.h"

#include <fcl/geometry/bvh/BVH_model.h>
#include <fcl/narrowphase/collision.h>

namespace margaya {

using Mesh = fcl::BVHModel<fcl::OBBRSSd>;

struct Collider::Inside {
  std::vector<std::shared_ptr<Mesh>> meshes;
};

Collider::Collider() : inside_(std::make_unique<Inside>()) {}
Collider::~Collider() = default;

std::unique_ptr<Collider> new_collider() { return std::make_unique<Collider>(); }

void Collider::add(rust::Slice<const float> positions,
                   rust::Slice<const std::uint32_t> indices) {
  std::vector<fcl::Vector3d> points;
  points.reserve(positions.size() / 3);
  for (std::size_t at = 0; at + 2 < positions.size(); at += 3) {
    points.emplace_back(positions[at], positions[at + 1], positions[at + 2]);
  }
  std::vector<fcl::Triangle> triangles;
  triangles.reserve(indices.size() / 3);
  for (std::size_t at = 0; at + 2 < indices.size(); at += 3) {
    triangles.emplace_back(indices[at], indices[at + 1], indices[at + 2]);
  }
  auto mesh = std::make_shared<Mesh>();
  mesh->beginModel(int(triangles.size()), int(points.size()));
  mesh->addSubModel(points, triangles);
  mesh->endModel();
  inside_->meshes.push_back(std::move(mesh));
}

rust::Vec<RawTouch> Collider::touches(const Placing& a, const Placing& b,
                                      std::size_t most) const {
  // The columns are a rotation and a move; Rust has taken out any stretch.
  const auto place = [](const Placing& of) {
    fcl::Transform3d out = fcl::Transform3d::Identity();
    for (int column = 0; column < 4; ++column) {
      for (int row = 0; row < 3; ++row) out(row, column) = of.matrix[column * 4 + row];
    }
    return out;
  };
  const Mesh* left = inside_->meshes.at(a.mesh).get();
  const Mesh* right = inside_->meshes.at(b.mesh).get();
  fcl::CollisionRequestd request(most, true);
  fcl::CollisionResultd result;
  fcl::collide(left, place(a), right, place(b), request, result);
  rust::Vec<RawTouch> out;
  for (std::size_t at = 0; at < result.numContacts(); ++at) {
    const fcl::Contactd& contact = result.getContact(at);
    if (contact.b1 < 0 || contact.b2 < 0) continue;
    RawTouch touch;
    touch.point = {contact.pos[0], contact.pos[1], contact.pos[2]};
    // The library may answer with the two sides swapped.
    const bool swapped = contact.o1 == right && left != right;
    touch.a = std::uint64_t(swapped ? contact.b2 : contact.b1);
    touch.b = std::uint64_t(swapped ? contact.b1 : contact.b2);
    out.push_back(touch);
  }
  return out;
}

}  // namespace margaya
