#pragma once

#include <cstdint>
#include <memory>
#include <stdexcept>
#include <string>
#include <vector>

#include "rust/cxx.h"

namespace margaya {

struct RawModel;
struct RawTouch;
struct ReadOptions;
struct Placing;
enum class Format : std::uint8_t;

// A failure with a reason, handed to Rust as "code|message".
class Refused : public std::runtime_error {
 public:
  Refused(const char* code, const std::string& message);
};

// Turns the CAD kernel's own exceptions into a Refused. Call it in a catch.
[[noreturn]] void rethrow();

rust::String kernel_version();
RawModel read_model(rust::Str path, Format format, const ReadOptions& options);

// The triangle meshes of the parts, ready to be tested against each other.
class Collider {
 public:
  Collider();
  ~Collider();
  void add(rust::Slice<const float> positions, rust::Slice<const std::uint32_t> indices);
  rust::Vec<RawTouch> touches(const Placing& a, const Placing& b, std::size_t most) const;

 private:
  struct Inside;
  std::unique_ptr<Inside> inside_;
};

std::unique_ptr<Collider> new_collider();

#ifdef MARGAYA_SAMPLES
void write_sample(rust::Str name, rust::Str path);
#endif

}  // namespace margaya
