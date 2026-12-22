.syntax unified
.thumb
.section .hook,"ax",%progbits
.global f2_hook
.thumb_func
f2_hook:
    push {r4,lr}
    bl f2_filter
    pop {r4,pc}

.section .clock_hook,"ax",%progbits
.thumb_func
clock_hook:
    b clock_guard

.section .clock_guard,"ax",%progbits
.thumb_func
clock_guard:
    mov r4, r1
    ldrh r0, [r4, #4]
    cmp r0, #6
    bne reject
    ldrb r0, [r4, #11]
    cmp r0, #0xa5
    bne reject
    b stock_clock_write
reject:
    pop {r3, r4, r5, pc}


/* The stock one-second RTC task calls this with the calendar in r4 and
 * application state in r5. Keep the initial measurement, then start one
 * conversion on each five-minute wall clock boundary. */
.section .schedule_hook,"ax",%progbits
.thumb_func
schedule_hook:
    bl f2_measure_due
    b stock_schedule_resume

.section .sample_hook,"ax",%progbits
.thumb_func
sample_hook:
    bl f2_sample_update

.section .schedule,"ax",%progbits
.global f2_measure_due
.thumb_func
f2_measure_due:
    push {r3, lr}
    ldr r0, =0x07fd4634
    ldrb r0, [r0]
    cmp r0, #0
    beq measure
    ldrb r0, [r5, #0]
    cmp r0, #0
    bne measure
    ldrb r0, [r5, #6]
    cmp r0, #0
    beq measure
    ldrb r0, [r4, #6]
    cmp r0, #0
    bne done
    ldrb r0, [r4, #5]
    movs r1, #5
    bl stock_divmod
    cmp r1, #0
    bne done
measure:
    bl stock_sensor_start
done:
    pop {r3, pc}

/* Update the packet ID only after the stock conversion has stored a sample.
 * Identical advertisements are repeated for reception and OTA discovery. */
.global f2_sample_update
.thumb_func
f2_sample_update:
    push {r4, lr}
    bl stock_sample_store
    ldr r4, =0x07fd4634
    ldrb r0, [r4]
    adds r0, #1
    uxtb r0, r0
    cmp r0, #0
    /* Zero is reserved for boot, before any actual sensor sample. */
    bne store_id
    movs r0, #1
store_id:
    strb r0, [r4]
    bl f2_advertise_refresh
    pop {r4, pc}
    .ltorg
