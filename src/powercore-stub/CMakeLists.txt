# Executor without a PowerPC interpreter: the CPU state its code is written
# against, under the library name the interpreter had (see PowerCore.h).
add_library(PowerCore STATIC PowerCore.h powercore_stub.cpp)
target_include_directories(PowerCore PUBLIC .)
target_compile_features(PowerCore PUBLIC cxx_std_20)
