# The native engine worker (batch 41 o1, Niulang 0239): a separate program, OCCT linked dynamically (LGPL-2.1 as a
# separate library, Zhinü PLAN §9). Built by build.sh in the conda-forge environment of environment.lock.
cmake_minimum_required(VERSION 3.20)
project(niulang_occt_worker CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
if(NOT CMAKE_BUILD_TYPE)
  set(CMAKE_BUILD_TYPE Release)
endif()

# Exactly the OCCT the WebAssembly engine is built from (replicad-opencascadejs 1.2.1: OCCT V8_0_1).
find_package(OpenCASCADE 8.0.1 EXACT REQUIRED CONFIG)

add_executable(niulang-occt-worker src/main.cpp)
target_include_directories(niulang-occt-worker PRIVATE ${OpenCASCADE_INCLUDE_DIR})
# Only the toolkits the worker's messages use (no visualisation, no VTK): checked with ldd in the report.
target_link_libraries(niulang-occt-worker PRIVATE
  TKernel TKMath TKG2d TKG3d TKGeomBase TKGeomAlgo TKBRep TKTopAlgo TKPrim TKBO TKBool TKFillet TKOffset TKFeat TKHLR
  TKShHealing TKMesh TKDESTEP TKXSBase TKDE)
# Only what it calls: a toolkit listed but not used isn't loaded.
target_link_options(niulang-occt-worker PRIVATE -Wl,--as-needed)
# Built on OCCT from source (build.sh QIXI_OCCT=source, batch 41 o5): only the build label in `info` changes.
option(QIXI_OCCT_SOURCE "linked to OCCT built by build-occt.sh" OFF)
if(QIXI_OCCT_SOURCE)
  target_compile_definitions(niulang-occt-worker PRIVATE QIXI_OCCT_SOURCE=1)
endif()
# No fused multiply-add: the WebAssembly worker's arithmetic has none, so the same sums give the same numbers (o2).
target_compile_options(niulang-occt-worker PRIVATE -Wall -Wextra -ffp-contract=off)

