stock_clock_write = 0x07fc7956;
stock_schedule_resume = 0x07fc81c4;
stock_divmod = 0x07f1dfb8;
stock_sensor_start = 0x07fc9542;
stock_sample_store = 0x07fc8270;

SECTIONS {
    .hook 0x07fc5032 : { *(.hook) }
    .initial 0x07fc7100 : { *(.initial) *(.rodata*) }
    .filter 0x07fc719c : { *(.filter) }
    .refresh 0x07fc7248 : { *(.refresh) }
    .clock_guard 0x07fc7260 : { *(.clock_guard) }
    .schedule 0x07fc7274 : { *(.schedule) }
    .clock_hook 0x07fc7954 : { *(.clock_hook) }
    .schedule_hook 0x07fc81aa : { *(.schedule_hook) }
    .sample_hook 0x07fc9510 : { *(.sample_hook) }
    /DISCARD/ : { *(.comment*) *(.ARM.attributes*) *(.note*) *(.ARM.exidx*) }
}
ASSERT(SIZEOF(.hook) == 8, "advertisement hook must be eight bytes")
ASSERT(SIZEOF(.initial) <= 0x9c, "initial exceeds original function")
ASSERT(SIZEOF(.filter) <= 0x9c, "filter exceeds original function")
ASSERT(SIZEOF(.refresh) <= 0x18, "refresh overlaps clock guard")
ASSERT(SIZEOF(.clock_guard) == 18, "clock guard size changed")
ASSERT(SIZEOF(.clock_hook) == 2, "clock hook must be two bytes")
ASSERT(SIZEOF(.schedule) <= 0x82, "schedule exceeds unused refresh tail")
ASSERT(SIZEOF(.schedule_hook) == 6, "schedule hook size changed")
ASSERT(SIZEOF(.sample_hook) == 4, "sample hook size changed")
