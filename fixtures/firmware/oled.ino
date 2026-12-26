// Draws on a 128x64 OLED (SSD1306, I2C address 0x3C) with the chip's own I2C hardware and no library: a frame, a
// diagonal from the top left corner, and a square that moves to the right. SDA is A4, SCL is A5.
const byte ADDRESS = 0x3C;

void step(byte control) {
  TWCR = _BV(TWINT) | _BV(TWEN) | control;
  while (!(TWCR & _BV(TWINT))) {}
}
void put(byte v) {
  TWDR = v;
  step(0);
}
void begin(byte what) {  // 0x00: commands follow, 0x40: dots follow
  step(_BV(TWSTA));
  put(ADDRESS << 1);
  put(what);
}
void end() {
  TWCR = _BV(TWINT) | _BV(TWEN) | _BV(TWSTO);
  while (TWCR & _BV(TWSTO)) {}
}

const byte START[] = {
  0xAE, 0xA8, 63, 0xD3, 0, 0x40,  // off, 64 rows, no offset, from row 0
  0xA1, 0xC8, 0xDA, 0x12,         // the way the panel is mounted
  0x81, 0xCF, 0x8D, 0x14,         // contrast, its own supply for the dots
  0x20, 0, 0xA4, 0xA6, 0xAF       // write row by row, show the memory, not inverted, on
};

void setup() {
  pinMode(A4, INPUT_PULLUP);  // both wires rest high
  pinMode(A5, INPUT_PULLUP);
  TWBR = 12;  // 400 kHz
  delay(10);
  begin(0x00);
  for (byte i = 0; i < sizeof START; i++) put(START[i]);
  end();
}

byte left = 70;

void loop() {
  begin(0x00);
  put(0x21); put(0); put(127);  // all columns, all pages
  put(0x22); put(0); put(7);
  end();
  begin(0x40);
  for (byte page = 0; page < 8; page++) for (byte x = 0; x < 128; x++) {
    byte dots = x == 0 || x == 127 ? 0xFF : 0;
    if (page == 0) dots |= 0x01;
    if (page == 7) dots |= 0x80;
    if (x >> 3 == page) dots |= 1 << (x & 7);
    if ((page == 3 || page == 4) && x >= left && x < left + 16) dots = 0xFF;
    put(dots);
  }
  end();
  left = left < 100 ? left + 5 : 70;
  delay(100);
}
