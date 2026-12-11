cmake_minimum_required(VERSION 3.12...3.17)

if(${CMAKE_SOURCE_DIR} STREQUAL ${CMAKE_BINARY_DIR})
    message(FATAL_ERROR "In-source build not allowed (for your own good)")
endif()

# Use packaged CMake modules for use with find_package(...), if and as needed
list(APPEND CMAKE_MODULE_PATH ${CMAKE_CURRENT_LIST_DIR}/cmake)

project(Executor2000 VERSION 0.1.0)

if( NOT EXISTS "${CMAKE_SOURCE_DIR}/syn68k/CMakeLists.txt" )
    message( FATAL_ERROR
        "The git submodule 'syn68k' is not available. Please run\n"
        "git submodule update --init --recursive" )
endif()


set(CMAKE_CXX_STANDARD 20)

if(EMSCRIPTEN)
    # The browser build runs everything on one thread: no emulator thread,
    # no timer thread or signal, no worker pool.  See
    # docs/subsystems/browser-host.md.
    add_compile_definitions(EXECUTOR_SINGLE_THREADED LITTLEENDIAN
                            SYN68K_HOST_POLL)
    # Exceptions are used for control flow (e.g. ExitToShell), so every
    # translation unit, Boost included, uses the same exception model.
    add_compile_options(-fexceptions)
    add_link_options(-fexceptions)
endif()

if(WIN32)
    add_compile_definitions(
        # Don't warn if standard C library functions get used.
        # The alternatives suggested by Microsoft are an *optional* part of the
        # standard and many of them are actually not useful for us.
        _CRT_SECURE_NO_WARNINGS

        # Dont't warn if POSIX functions are used by their proper name.
        # There is really no need to rename POSIX standard functions that
        # aren't defined in C standard headers anyway and thus aren't subject
        # to the C standard's rules for naming non-standard identifiers.
        # Microsoft should know better, after all they're supplying <windows.h> as well...
        _CRT_NONSTDC_NO_WARNINGS
    )
endif()

if(CMAKE_GENERATOR STREQUAL "Xcode")
    add_compile_options($<$<CONFIG:Debug,RelWithDebInfo>:-g>)
endif()

enable_testing()

option(NO_STATIC_BOOST NO)
if((APPLE OR NOT UNIX) AND NOT NO_STATIC_BOOST)
   set(Boost_USE_STATIC_LIBS YES)
endif()
add_compile_definitions(BOOST_ALL_NO_LIB)

configure_file(lmdbxx/lmdb++.h lmdbxx/lmdb++.h COPYONLY)
add_library(lmdb
    lmdb/libraries/liblmdb/lmdb.h lmdb/libraries/liblmdb/mdb.c
    lmdb/libraries/liblmdb/midl.h lmdb/libraries/liblmdb/midl.c
    lmdbxx/lmdb++.h)
target_include_directories(lmdb PUBLIC lmdb/libraries/liblmdb ${CMAKE_CURRENT_BINARY_DIR}/lmdbxx/)
if(EMSCRIPTEN)
    # Robust mutexes recover locks held by a crashed process; a browser
    # page has no other process, and Emscripten's libc lacks them.
    target_compile_definitions(lmdb PRIVATE MDB_USE_ROBUST=0)
endif()

include(cmrc/CMakeRC.cmake)
cmrc_add_resource_library(resources
        WHENCE res
        res/System
        res/System.ad
        res/Browser
        res/Browser.ad
        res/Printer
        res/Printer.ad
        res/godata.sav
        res/printdef.ini
        res/printers.ini

        res/about/1_License.txt
        res/about/2_Credits.txt
        res/about/3_Tips.txt
    )

add_subdirectory(syn68k)
# No PowerPC interpreter: the CPU state Executor's code is written against
# (src/powercore-stub/PowerCore.h).
add_subdirectory(src/powercore-stub)
# cxmon, the debugger behind --break and --debug-cmd, is GPL 2 or later, so
# a binary that links it is GPL. The browser build leaves it out, so the
# runtime the site serves keeps Executor's own MIT license.
if(EMSCRIPTEN)
    set(EXECUTOR_DEBUGGER OFF CACHE BOOL "" FORCE)
else()
    option(EXECUTOR_DEBUGGER "Build the cxmon debugger (GPL 2 or later)" ON)
endif()
if(EXECUTOR_DEBUGGER)
    add_subdirectory(cxmon)
endif()
add_subdirectory(src)
if(EMSCRIPTEN)
    # A cross build runs its generator programs on the build machine.
    # Emscripten's toolchain runs them under Node; give them the host
    # filesystem, since they read and write files in the build tree.
    foreach(generator syngen map_to_c
                      mkseedtables mkultable mksspairtable)
        target_link_options(${generator} PRIVATE
            -sNODERAWFS=1 -sALLOW_MEMORY_GROWTH=1 -sEXIT_RUNTIME=1)
    endforeach()
else()
    add_subdirectory(tools)
    add_subdirectory(tests)
endif()

macro(install_qt5_plugin _qt_plugin_name _qt_plugins_var _prefix)
    get_target_property(_qt_plugin_path "${_qt_plugin_name}" LOCATION)
    if(EXISTS "${_qt_plugin_path}")
        get_filename_component(_qt_plugin_file "${_qt_plugin_path}" NAME)
        get_filename_component(_qt_plugin_type "${_qt_plugin_path}" PATH)
        get_filename_component(_qt_plugin_type "${_qt_plugin_type}" NAME)
        set(_qt_plugin_dest "${_prefix}/${_qt_plugin_type}")
        install(FILES "${_qt_plugin_path}"
            DESTINATION "${_qt_plugin_dest}")
        set(${_qt_plugins_var}
            "${${_qt_plugins_var}};\$ENV{DEST_DIR}\${CMAKE_INSTALL_PREFIX}/${_qt_plugin_dest}/${_qt_plugin_file}")
    else()
        message(FATAL_ERROR "QT plugin ${_qt_plugin_name} not found")
    endif()
endmacro()

find_package(Qt6 COMPONENTS Gui)
find_package(Boost CONFIG)

set(DIRS)
list(APPEND DIRS ${CMAKE_BINARY_DIR})
list(APPEND DIRS ${Boost_LIBRARY_DIRS})

if(TARGET front-end-qt)
    get_target_property(QT_GUI_LOCATION Qt6::Gui LOCATION)
    get_filename_component(QT_GUI_LOCATION "${QT_GUI_LOCATION}" PATH)
    list(APPEND DIRS ${QT_GUI_LOCATION})
endif()



set(CPACK_PACKAGE_CONTACT "Wolfgang Thaller <wolfgang.thaller@gmx.net>")
set(CPACK_STRIP_FILES TRUE)
set(CPACK_DEBIAN_PACKAGE_SHLIBDEPS YES)
#set(CPACK_RESOURCE_FILE_LICENSE "${CMAKE_SOURCE_DIR}/COPYING")
set(CPACK_RESOURCE_FILE_README "${CMAKE_SOURCE_DIR}/README.md")


if(WIN32)
    set(CPACK_GENERATOR "ZIP")

    # This deployment path is Qt 5-specific: it looks up the Qt5 plugin target
    # and uses the LOCATION property, neither of which exists for Qt 6.  Skip
    # it for Qt 6 builds (which need qt_generate_deploy_app_script instead),
    # so that configuring a Qt 6 Windows build does not fail here.
    if(TARGET front-end-qt AND TARGET Qt5::QWindowsIntegrationPlugin)
        install_qt5_plugin("Qt5::QWindowsIntegrationPlugin" QT_PLUGINS "bin/")

        set(APPS "\${CMAKE_INSTALL_PREFIX}/bin/executor.exe")
        install(CODE "include(BundleUtilities)\nfixup_bundle(\"${APPS}\" \"${QT_PLUGINS}\" \"${DIRS}\")")
    endif()

    if(NOT MSVC)
        set(CPACK_SYSTEM_NAME win64-mingw)
    endif()
elseif(APPLE)
    set(CPACK_GENERATOR "DragNDrop")

    option(RUN_FIXUP_BUNDLE YES)
    if(TARGET front-end-qt AND RUN_FIXUP_BUNDLE)
        install_qt5_plugin("Qt5::QCocoaIntegrationPlugin" QT_PLUGINS "Executor 2000.app/Contents/PlugIns")

        set(APPS "\${CMAKE_INSTALL_PREFIX}/Executor\ 2000.app")
        install(CODE "include(BundleUtilities)\nfixup_bundle(\"${APPS}\" \"${QT_PLUGINS}\" \"${DIRS}\")")
    endif()

    set(CPACK_SYSTEM_NAME macOS)
    set(CPACK_DMG_VOLUME_NAME "Executor 2000")
    #set(CPACK_DMG_DS_STORE_SETUP_SCRIPT ${CMAKE_SOURCE_DIR}/icon/CMakeDSStore.applescript)
    set(CPACK_DMG_DS_STORE ${CMAKE_SOURCE_DIR}/icon/DS_Store)
else()
    set(CPACK_GENERATOR "TBZ2")
endif()


include(CPack)
