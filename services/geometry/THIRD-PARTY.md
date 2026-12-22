# Third-party software in the geometry service

The service is part of Margaya and is licensed under the AGPL-3.0. It is
built from the crates and linked against the system libraries below. Every
system library is linked dynamically from the Debian packages named here, so
each can be replaced by another build of the same library. The image keeps the
Debian copyright file of each package in `/usr/share/doc/<package>/copyright`
and its package record in `/var/lib/dpkg/status.d/`, so scanners see them.

## System libraries (Debian 13 packages)

| Package | Version | Licence | Why |
| --- | --- | --- | --- |
| libocct-foundation-7.8, -modeling-data-7.8, -modeling-algorithms-7.8, -ocaf-7.8, -data-exchange-7.8, -visualization-7.8 | 7.8.1 | LGPL-2.1 with the OpenCASCADE exception | Reads STEP, IGES and BREP, meshes and measures shapes, reads PMI |
| libfcl0.7 | 0.7.0 | BSD-3-Clause | Finds where meshes cross |
| libccd2 | 2.1 | BSD-3-Clause | Used by FCL |
| liboctomap1.9t64 | 1.9.7 | BSD-3-Clause | Used by FCL |
| libtbb12 | 2022.1.0 | Apache-2.0 | Threads for OpenCASCADE |
| libssl3t64 | 3.5 | Apache-2.0 | HTTPS downloads |
| ca-certificates | 20250419+deb13u1 | MPL-2.0 and GPL-2+ | Trusted roots for HTTPS |
| libfreeimage3 | 3.18.0 | GPL-2.0, GPL-3.0 or FreeImage Public Licence; used under GPL-3.0 | Loaded by the OpenCASCADE visual library; the service does not call it |
| libjbig0 | 2.1 | GPL-2.0-or-later | Loaded through libtiff |
| libraw23t64 | 0.21.4 | LGPL-2.1 or CDDL-1.0 | Loaded through FreeImage |
| libfreetype6 | 2.13.3 | FreeType Licence (or GPL-2) | Loaded through OpenCASCADE |
| libfontconfig1 | 2.15.0 | MIT-style | Loaded through OpenCASCADE |
| libx11-6, libxau6, libxcb1, libxdmcp6 | 1.8.12, 1.0.11, 1.17.0, 1.1.5 | MIT/X11 | Loaded through OpenCASCADE; no display is opened |
| libopenexr-3-1-30, libimath-3-1-29t64 | 3.2.12, 3.1.12 | BSD-3-Clause | Loaded through FreeImage |
| libopenjp2-7 | 2.5.3 | BSD-2-Clause | Loaded through FreeImage |
| libjxr0t64 | 1.2 | BSD-2-Clause | Loaded through FreeImage |
| libjpeg62-turbo | 2.1.5 | IJG, BSD-3-Clause, Zlib | Loaded through FreeImage |
| libpng16-16t64 | 1.6.48 | libpng licence | Loaded through FreeImage |
| libtiff6 | 4.7.0 | libtiff (BSD-like) | Loaded through FreeImage |
| libwebp7, libwebpmux3, libsharpyuv0 | 1.5.0 | BSD-3-Clause | Loaded through FreeImage |
| liblcms2-2 | 2.16 | MIT | Loaded through FreeImage |
| liblerc4 | 4.0.0 | Apache-2.0 | Loaded through libtiff |
| libdeflate0 | 1.23 | MIT | Loaded through libtiff |
| libbrotli1 | 1.1.0 | MIT | Loaded through FreeType |
| libexpat1 | 2.9.0 | MIT | Loaded through fontconfig |
| libbz2-1.0 | 1.0.8 | BSD-style | Loaded through FreeType |
| liblzma5 | 5.8.1 | 0BSD and public domain | Loaded through libtiff |
| libzstd1 | 1.5.7 | BSD-3-Clause or GPL-2.0 | Loaded through libtiff |
| zlib1g | 1.3.1 | Zlib | Compression |
| libgomp1 | 14.2.0 | GPL-3.0 with the GCC runtime exception | OpenMP runtime |
| libc6, libgcc-s1, libstdc++6 | from the base image | LGPL-2.1+, GPL-3.0 with the GCC runtime exception | C and C++ runtime |

The GPL-licensed libraries above are compatible with the AGPL-3.0 of the
service. The base image is `debian:trixie-slim`.

## Built into the program

meshoptimizer (MIT) is compiled into the program through the `meshopt` crate.
The licence texts of all crates are in the crates' sources in
`Cargo.lock`; the list below is made with
`cargo tree --locked -p margaya-geometry-service -e normal,build --prefix none --format "{p}|{l}"`.

| Crate | Licence |
| --- | --- |
| adler2 2.0.1 | 0BSD OR MIT OR Apache-2.0 |
| atomic-waker 1.1.2 | Apache-2.0 OR MIT |
| autocfg 1.5.2 | Apache-2.0 OR MIT |
| axum 0.8.9 | MIT |
| axum-core 0.5.6 | MIT |
| base64 0.22.1 | MIT OR Apache-2.0 |
| base64 0.23.1 | MIT OR Apache-2.0 |
| bitflags 2.13.2 | MIT OR Apache-2.0 |
| block-buffer 0.10.4 | MIT OR Apache-2.0 |
| bytes 1.12.2 | MIT |
| cc 1.15.0 | MIT OR Apache-2.0 |
| cfg-if 1.0.5 | MIT OR Apache-2.0 |
| codespan-reporting 0.13.1 | Apache-2.0 |
| cpufeatures 0.2.17 | MIT OR Apache-2.0 |
| crc32fast 1.5.6 | MIT OR Apache-2.0 |
| crypto-common 0.1.7 | MIT OR Apache-2.0 |
| cxx 1.0.206 | MIT OR Apache-2.0 |
| cxx-build 1.0.206 | MIT OR Apache-2.0 |
| cxxbridge-flags 1.0.206 | MIT OR Apache-2.0 |
| cxxbridge-macro 1.0.206 | MIT OR Apache-2.0 |
| digest 0.10.7 | MIT OR Apache-2.0 |
| displaydoc 0.2.7 | MIT OR Apache-2.0 |
| equivalent 1.0.3 | Apache-2.0 OR MIT |
| errno 0.3.15 | MIT OR Apache-2.0 |
| fastrand 2.5.0 | Apache-2.0 OR MIT |
| fdeflate 0.3.7 | MIT OR Apache-2.0 |
| find-msvc-tools 0.1.18 | MIT OR Apache-2.0 |
| flate2 1.1.11 | MIT OR Apache-2.0 |
| float-cmp 0.10.0 | MIT |
| foldhash 0.2.0 | Zlib |
| foreign-types 0.3.2 | MIT/Apache-2.0 |
| foreign-types-shared 0.1.1 | MIT/Apache-2.0 |
| form_urlencoded 1.2.3 | MIT OR Apache-2.0 |
| futures-channel 0.3.34 | MIT OR Apache-2.0 |
| futures-core 0.3.34 | MIT OR Apache-2.0 |
| futures-task 0.3.34 | MIT OR Apache-2.0 |
| futures-util 0.3.34 | MIT OR Apache-2.0 |
| generic-array 0.14.7 | MIT |
| getrandom 0.4.4 | MIT OR Apache-2.0 |
| hashbrown 0.17.2 | MIT OR Apache-2.0 |
| http 1.6.0 | MIT OR Apache-2.0 |
| http-body 1.1.0 | MIT |
| http-body-util 0.1.5 | MIT |
| httparse 1.10.1 | MIT OR Apache-2.0 |
| httpdate 1.0.4 | MIT OR Apache-2.0 |
| hyper 1.13.1 | MIT |
| hyper-tls 0.6.0 | MIT/Apache-2.0 |
| hyper-util 0.1.22 | MIT |
| icu_collections 2.4.0 | Unicode-3.0 |
| icu_locale_core 2.4.0 | Unicode-3.0 |
| icu_normalizer 2.4.0 | Unicode-3.0 |
| icu_normalizer_data 2.4.0 | Unicode-3.0 |
| icu_properties 2.4.0 | Unicode-3.0 |
| icu_properties_data 2.4.0 | Unicode-3.0 |
| icu_provider 2.4.0 | Unicode-3.0 |
| idna 1.1.0 | MIT OR Apache-2.0 |
| idna_adapter 1.2.2 | Apache-2.0 OR MIT |
| indexmap 2.15.0 | Apache-2.0 OR MIT |
| ipnet 2.12.3 | MIT OR Apache-2.0 |
| itoa 1.0.19 | MIT OR Apache-2.0 |
| libc 0.2.192 | MIT OR Apache-2.0 |
| link-cplusplus 1.0.12 | MIT OR Apache-2.0 |
| linux-raw-sys 0.12.1 | Apache-2.0 WITH LLVM-exception OR Apache-2.0 OR MIT |
| litemap 0.8.3 | Unicode-3.0 |
| log 0.4.35 | MIT OR Apache-2.0 |
| matchit 0.8.4 | MIT AND BSD-3-Clause |
| memchr 2.8.4 | Unlicense OR MIT |
| meshopt 0.7.0 | MIT OR Apache-2.0 |
| mime 0.3.18 | MIT OR Apache-2.0 |
| miniz_oxide 0.8.9 | MIT OR Zlib OR Apache-2.0 |
| miniz_oxide 0.9.1 | MIT OR Zlib OR Apache-2.0 |
| mio 1.2.6 | MIT |
| native-tls 0.2.18 | MIT OR Apache-2.0 |
| num-traits 0.2.19 | MIT OR Apache-2.0 |
| once_cell 1.21.4 | MIT OR Apache-2.0 |
| openssl 0.10.83 | Apache-2.0 |
| openssl-macros 0.1.2 | MIT OR Apache-2.0 |
| openssl-probe 0.2.2 | MIT OR Apache-2.0 |
| openssl-sys 0.9.119 | MIT |
| percent-encoding 2.3.2 | MIT OR Apache-2.0 |
| pin-project-lite 0.2.19 | Apache-2.0 OR MIT |
| pkg-config 0.3.34 | MIT OR Apache-2.0 |
| png 0.18.1 | MIT OR Apache-2.0 |
| potential_utf 0.1.6 | Unicode-3.0 |
| proc-macro2 1.0.107 | MIT OR Apache-2.0 |
| quote 1.0.47 | MIT OR Apache-2.0 |
| reqwest 0.13.5 | MIT OR Apache-2.0 |
| rustix 1.1.6 | Apache-2.0 WITH LLVM-exception OR Apache-2.0 OR MIT |
| rustls-pki-types 1.16.0 | MIT OR Apache-2.0 |
| scratch 1.0.9 | MIT OR Apache-2.0 |
| seccompiler 0.5.0 | Apache-2.0 OR BSD-3-Clause |
| serde 1.0.230 | MIT OR Apache-2.0 |
| serde_core 1.0.230 | MIT OR Apache-2.0 |
| serde_derive 1.0.230 | MIT OR Apache-2.0 |
| serde_json 1.0.157 | MIT OR Apache-2.0 |
| sha2 0.10.9 | MIT OR Apache-2.0 |
| shlex 2.0.1 | MIT OR Apache-2.0 |
| signal-hook-registry 1.4.9 | MIT OR Apache-2.0 |
| simd-adler32 0.3.10 | MIT |
| slab 0.4.12 | MIT |
| smallvec 1.16.7 | MIT OR Apache-2.0 |
| socket2 0.6.7 | MIT OR Apache-2.0 |
| stable_deref_trait 1.2.1 | MIT OR Apache-2.0 |
| subtle 2.6.1 | BSD-3-Clause |
| syn 3.0.10 | MIT OR Apache-2.0 |
| sync_wrapper 1.0.3 | Apache-2.0 |
| synstructure 0.14.0 | MIT |
| tempfile 3.27.0 | MIT OR Apache-2.0 |
| termcolor 1.4.1 | Unlicense OR MIT |
| thiserror 2.0.21 | MIT OR Apache-2.0 |
| thiserror-impl 2.0.21 | MIT OR Apache-2.0 |
| tinystr 0.8.5 | Unicode-3.0 |
| tokio 1.55.0 | MIT |
| tokio-macros 2.7.2 | MIT |
| tokio-native-tls 0.3.1 | MIT |
| tower 0.5.3 | MIT |
| tower-http 0.6.11 | MIT |
| tower-layer 0.3.3 | MIT |
| tower-service 0.3.3 | MIT |
| tracing 0.1.45 | MIT |
| tracing-core 0.1.37 | MIT |
| try-lock 0.2.5 | MIT |
| typenum 1.20.1 | MIT OR Apache-2.0 |
| unicode-ident 1.0.27 | (MIT OR Apache-2.0) AND Unicode-3.0 |
| unicode-width 0.2.3 | MIT OR Apache-2.0 |
| url 2.5.9 | MIT OR Apache-2.0 |
| utf8_iter 1.1.0 | Apache-2.0 OR MIT |
| utf_types 1.0.0 | Apache-2.0 OR MIT |
| vcpkg 0.2.15 | MIT/Apache-2.0 |
| version_check 0.9.5 | MIT/Apache-2.0 |
| want 0.3.2 | MIT |
| writeable 0.6.4 | Unicode-3.0 |
| yoke 0.8.4 | Unicode-3.0 |
| yoke-derive 0.8.4 | Unicode-3.0 |
| zerofrom 0.1.8 | Unicode-3.0 |
| zerofrom-derive 0.1.8 | Unicode-3.0 |
| zeroize 1.9.2 | Apache-2.0 OR MIT |
| zerotrie 0.2.5 | Unicode-3.0 |
| zerovec 0.11.9 | Unicode-3.0 |
| zerovec-derive 0.11.7 | Unicode-3.0 |
| zmij 1.0.23 | MIT |
