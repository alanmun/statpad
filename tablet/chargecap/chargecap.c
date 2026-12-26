/*
 * chargecap: read the tablet's charger chip, and lower the voltage it
 * charges the battery to.
 *
 * The GT-N8013's charger is a Summit SMB347 on I2C bus 13, address 0x06. Its
 * kernel driver always sets a "float voltage" of 4.20 V, which is 100%. The
 * kernel offers no way to change that, so this talks to the chip directly,
 * the same way the driver does. A lower float voltage makes the charger hold
 * the battery at a partial charge while still powering the tablet.
 *
 *   chargecap status       print the chip's registers
 *   chargecap float        print the float voltage in millivolts
 *   chargecap float 4000   set it. Only 3900 to 4200 is accepted.
 *   chargecap charging     print 1 while current is going into the battery, else 0
 *   chargecap restart      start a new charge, the way the driver does:
 *                          charging off, then on again
 *
 * Why restart exists: once the chip has finished a charge it does not start
 * another by itself (the driver switches that off), and the driver only
 * starts one after a battery it thinks is full has sagged. Held below full,
 * the battery is never "full", so a battery that drains stays drained.
 *
 * It can only ever lower the voltage from the driver's 4.20 V, never raise
 * it past that. A restart, or unplugging and replugging the charger, puts
 * the driver's 4.20 V back.
 *
 * Built with no C library, so it needs nothing but a compiler: see build.sh.
 * Registers are from the kernel's drivers/power/smb347_charger.c.
 */

#define I2C_DEV "/dev/i2c-13"
#define CHIP 0x06
#define REG_FLOAT 0x03
#define REG_COMMAND_A 0x30
#define CHARGING_OFF 0x80      /* the driver's own two values */
#define CHARGING_ON 0x82
#define REG_STATUS_C 0x3d
#define NOW_CHARGING 0x06      /* 0 none, else pre-charge, fast or taper */
#define FLOAT_MASK 0x3f        /* 3.50 V + 20 mV per step */
#define LOWEST_MV 3900
#define HIGHEST_MV 4200

#define I2C_SLAVE_FORCE 0x0706 /* the kernel driver holds the address */
#define I2C_SMBUS 0x0720
#define SMBUS_BYTE_DATA 2

struct smbus_args {
    unsigned char read;
    unsigned char reg;
    unsigned int size;
    unsigned char *data;
};

static long sys(long nr, long a, long b, long c) {
    register long r7 __asm__("r7") = nr;
    register long r0 __asm__("r0") = a;
    register long r1 __asm__("r1") = b;
    register long r2 __asm__("r2") = c;
    __asm__ volatile("svc 0" : "+r"(r0) : "r"(r7), "r"(r1), "r"(r2) : "memory");
    return r0;
}

static void quit(int code) { for (;;) sys(1, code, 0, 0); }

static void say(const char *s) {
    long n = 0;
    while (s[n]) n++;
    sys(4, 1, (long)s, n);
}

static void say_hex(unsigned v) {
    char out[5] = "0x00";
    out[2] = "0123456789abcdef"[(v >> 4) & 15];
    out[3] = "0123456789abcdef"[v & 15];
    say(out);
}

static void say_number(unsigned v) {
    static const unsigned tens[] = {1000, 100, 10, 1};
    char out[5];
    for (int i = 0; i < 4; i++) {
        char d = '0';
        while (v >= tens[i]) { v -= tens[i]; d++; }
        out[i] = d;
    }
    out[4] = 0;
    say(out);
}

static int fd;

static int reg_read(unsigned reg) {
    unsigned char data[34];
    struct smbus_args a = {1, (unsigned char)reg, SMBUS_BYTE_DATA, data};
    if (sys(54, fd, I2C_SMBUS, (long)&a) < 0) { say("chargecap: read failed\n"); quit(2); }
    return data[0];
}

static void reg_write(unsigned reg, unsigned value) {
    unsigned char data[34];
    struct smbus_args a = {0, (unsigned char)reg, SMBUS_BYTE_DATA, data};
    data[0] = (unsigned char)value;
    if (sys(54, fd, I2C_SMBUS, (long)&a) < 0) { say("chargecap: write failed\n"); quit(2); }
}

static int same(const char *a, const char *b) {
    while (*a && *a == *b) { a++; b++; }
    return *a == *b;
}

static unsigned float_mv(void) { return 3500 + 20 * (reg_read(REG_FLOAT) & FLOAT_MASK); }

void start_c(long *sp) {
    long argc = sp[0];
    char **argv = (char **)(sp + 1);

    fd = (int)sys(5, (long)I2C_DEV, 2 /* O_RDWR */, 0);
    if (fd < 0) { say("chargecap: cannot open " I2C_DEV " (root needed)\n"); quit(2); }
    if (sys(54, fd, I2C_SLAVE_FORCE, CHIP) < 0) { say("chargecap: chip not reachable\n"); quit(2); }

    if (argc == 2 && same(argv[1], "status")) {
        for (unsigned reg = 0; reg <= 0x3f; reg++) {
            if (reg == 0x0f) reg = 0x30;
            say_hex(reg); say("="); say_hex(reg_read(reg)); say("\n");
        }
        quit(0);
    }
    if (argc == 2 && same(argv[1], "charging")) {
        say(reg_read(REG_STATUS_C) & NOW_CHARGING ? "1\n" : "0\n");
        quit(0);
    }
    if (argc == 2 && same(argv[1], "restart")) {
        reg_write(REG_COMMAND_A, CHARGING_OFF);
        for (volatile int wait = 0; wait < 20000000; wait++) { }
        reg_write(REG_COMMAND_A, CHARGING_ON);
        quit(0);
    }
    if (argc == 2 && same(argv[1], "float")) {
        say_number(float_mv()); say("\n");
        quit(0);
    }
    if (argc == 3 && same(argv[1], "float")) {
        unsigned mv = 0, digits = 0;
        for (const char *p = argv[2]; *p; p++, digits++) {
            if (*p < '0' || *p > '9' || digits >= 4) { mv = 0; break; }
            mv = mv * 10 + (unsigned)(*p - '0');
        }
        if (mv < LOWEST_MV || mv > HIGHEST_MV) { say("chargecap: only 3900 to 4200 is accepted\n"); quit(1); }
        unsigned steps = 0;
        for (unsigned v = 3500; v + 20 <= mv; v += 20) steps++;
        unsigned old = reg_read(REG_FLOAT);
        unsigned want = (old & ~FLOAT_MASK & 0xff) | steps;
        if (want != old) reg_write(REG_FLOAT, want);
        say_number(float_mv()); say("\n");
        quit(0);
    }
    say("usage: chargecap status | float [millivolts] | charging | restart\n");
    quit(1);
}

__asm__(".globl _start\n_start:\n mov r0, sp\n bl start_c\n");
