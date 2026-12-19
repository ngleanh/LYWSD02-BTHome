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
