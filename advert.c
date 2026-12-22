/* Stock LYWSD02 F2 firmware 1.1.2_0097 only.
 * Addresses recovered from the exact SHA-256 in build.py.
 * Replacement entry points preserve the stock advertisement submission ABI.
 */
#include <stdint.h>
#include <stddef.h>
#include <stdbool.h>

#define TEMP_ADDR 0x07fd45fau
#define RH_ADDR 0x07fd45ebu
#define BATT_ADDR 0x07fd4624u
#define COUNTER_ADDR 0x07fd4634u

typedef int (*submit_t)(const uint8_t *, uint8_t, const uint8_t *, uint8_t);
typedef uint8_t (*state_t)(uint8_t);
#define submit ((submit_t)(0x07fc5033u))
#define gap_state ((state_t)(0x07f1bf1bu))

static __attribute__((section(".schedule"),noinline))
bool valid_sample(int16_t temp, uint8_t rh, uint8_t battery, uint8_t count) {
    return count != 0 &&
           battery <= 100 && rh <= 100 && temp >= -4500 && temp <= 13000;
}

__attribute__((section(".initial"),noinline,used))
void f2_advertise(void) {
    static const uint8_t ota_scan[] = {3,3,0xf5,0xfe};
    uint8_t ad[19];
    int16_t temp = *(volatile int16_t *)TEMP_ADDR;
    uint8_t rh = *(volatile uint8_t *)RH_ADDR;
    uint8_t battery = *(volatile uint8_t *)BATT_ADDR;
    uint8_t count = *(volatile uint8_t *)COUNTER_ADDR;
    /* Keep SUOTA service UUID advertised. BTHome periodic plaintext. */
    ad[0] = 3;
    ad[1] = 3;
    ad[2] = 0xf5;
    ad[3] = 0xfe;
    ad[4] = 14;
    ad[5] = 0x16;
    ad[6] = 0xd2;
    ad[7] = 0xfc;
    ad[8] = 0x40;
    ad[9] = 0;
    ad[10] = count;
    /* Stock data are signed hundredths °C and integer RH. */
    ad[11] = 1;
    ad[12] = battery;
    ad[13] = 2;
    ad[14] = (uint8_t)temp;
    ad[15] = (uint8_t)((uint16_t)temp >> 8);
    uint16_t h = (uint16_t)rh * 100u;
    ad[16] = 3;
    ad[17] = (uint8_t)h;
    ad[18] = (uint8_t)(h >> 8);
    if (!valid_sample(temp, rh, battery, count)) {
        /* Always keep OTA discovery; suppress implausible telemetry. */
        submit(ad, 4, ota_scan, sizeof(ota_scan));
        return;
    }
    /* Stock update API copies data immediately to its own retained buffer. */
    submit(ad, sizeof(ad), ota_scan, sizeof(ota_scan));
}

__attribute__((section(".refresh"),noinline,used))
void f2_advertise_refresh(void) {
    if (gap_state(4) == 2) {
        f2_advertise();
    }
}

/* The alternate stock MiBeacon callback updates scan response only.
 * Preserve unrelated advertisements, but replace any genuine FE95 AD. */
static __attribute__((always_inline)) inline bool contains_mibeacon(const uint8_t *data, uint8_t length) {
    if (!data || length > 31) {
        return false;
    }
    uint8_t offset = 0;
    while (offset < length) {
        uint8_t size = data[offset];
        if (!size || size >= length - offset) {
            break;
        }
        if (size >= 3 && data[offset + 1] == 0x16 &&
            data[offset + 2] == 0x95 && data[offset + 3] == 0xfe) {
            return true;
        }
        offset += (uint8_t)(size + 1);
    }
    return false;
}
__attribute__((section(".filter"),noinline,used))
int f2_filter(const uint8_t *adv, uint8_t adv_len, const uint8_t *scan, uint8_t scan_len) {
    if (contains_mibeacon(adv, adv_len) || contains_mibeacon(scan, scan_len)) {
        f2_advertise();
        return 0;
    }
    return ((submit_t)0x07fc6801u)(adv, adv_len, scan, scan_len);
}
