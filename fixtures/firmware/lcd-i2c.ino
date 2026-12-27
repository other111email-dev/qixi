// Writes to a 16x2 character display with an I2C board on its back (PCF8574, address 0x27), with the chip's own I2C
// hardware and no library. SDA is A4, SCL is A5. What the Arduino libraries Wire and LiquidCrystal_I2C do, in short.
const byte ADDRESS = 0x27;
const byte RS = 1, E = 4, LIGHT = 8;  // the display's pins on the PCF8574; its D4 to D7 are P4 to P7

bool step(byte control) {
  TWCR = _BV(TWINT) | _BV(TWEN) | control;
  while (!(TWCR & _BV(TWINT))) {}
  byte s = TWSR & 0xF8;
  return s == 0x08 || s == 0x10 || s == 0x18 || s == 0x28;
}
bool put(byte v) {
  TWDR = v;
  return step(0);
}
void pins(byte v) {
  if (step(_BV(TWSTA)) && put(ADDRESS << 1)) put(v | LIGHT);
  TWCR = _BV(TWINT) | _BV(TWEN) | _BV(TWSTO);
  while (TWCR & _BV(TWSTO)) {}
}
void half(byte v) {  // its data on P4 to P7
  pins(v | E);
  pins(v);
}
void send(byte v, bool letter) {
  half((v & 0xF0) | (letter ? RS : 0));
  half((v << 4) | (letter ? RS : 0));
}
void say(const char *text) {
  while (*text) send(*text++, true);
}

void setup() {
  digitalWrite(A4, HIGH);  // the chip's pull-ups on both lines
  digitalWrite(A5, HIGH);
  TWBR = 72;               // 100 kHz
  delay(50);
  pins(0);
  half(0x30);
  delay(5);
  half(0x30);
  delay(1);
  half(0x30);
  half(0x20);
  send(0x28, false);  // 4 bits, 2 lines
  send(0x0C, false);  // on, no cursor
  send(0x01, false);  // clear
  delay(2);
  send(0x80, false);
  say("Two wires, I2C");
}

void loop() {
  send(0xC0, false);
  say("up ");
  unsigned long s = millis() / 1000;
  send('0' + s / 10 % 10, true);
  send('0' + s % 10, true);
  say(" s");
  delay(200);
}
