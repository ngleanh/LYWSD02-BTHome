stock_clock_write = 0x07fc7956;

SECTIONS {
    .hook 0x07fc5032 : { *(.hook) }
    .initial 0x07fc7100 : { *(.initial) *(.rodata*) }
    .filter 0x07fc719c : { *(.filter) }
    .refresh 0x07fc7248 : { *(.refresh) }
    .clock_guard 0x07fc7260 : { *(.clock_guard) }
    .clock_hook 0x07fc7954 : { *(.clock_hook) }
    /DISCARD/ : { *(.comment*) *(.ARM.attributes*) *(.note*) *(.ARM.exidx*) }
}
ASSERT(SIZEOF(.hook) == 8, "advertisement hook must be eight bytes")
ASSERT(SIZEOF(.initial) <= 0x9c, "initial exceeds original function")
ASSERT(SIZEOF(.filter) <= 0x9c, "filter exceeds original function")
ASSERT(SIZEOF(.refresh) <= 0x18, "refresh overlaps clock guard")
ASSERT(SIZEOF(.clock_guard) == 18, "clock guard size changed")
ASSERT(SIZEOF(.clock_hook) == 2, "clock hook must be two bytes")
