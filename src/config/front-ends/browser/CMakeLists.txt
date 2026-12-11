# The browser front end exists only in an Emscripten build.
if(EMSCRIPTEN)
    add_library(front-end-browser
        default_vdriver.h
        browser.h
        browser.cpp
        browser_sound.h
        browser_sound.cpp
    )
    target_include_directories(front-end-browser PUBLIC .)
    target_link_libraries(front-end-browser syn68k romlib hostdisk)
endif()
