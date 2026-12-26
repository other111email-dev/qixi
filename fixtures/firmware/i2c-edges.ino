// What programs do with the I2C hardware that isn't by the book and works on a real chip: it prints each status code.
// With a 128x64 OLED (SSD1306) at 0x3C, SDA on A4, SCL on A5, and nothing at 0x50.
void show(byte s) {
  Serial.print(s, HEX);
  Serial.print(' ');
}
void go(byte control) {
  TWCR = _BV(TWINT) | _BV(TWEN) | control;
  while (!(TWCR & _BV(TWINT))) {}
}
void start() {
  go(_BV(TWSTA));
  show(TWSR);
}
void put(byte v) {
  TWDR = v;
  go(0);
  show(TWSR);
}
void stopNoWait() { TWCR = _BV(TWINT) | _BV(TWEN) | _BV(TWSTO); }

const byte COMMANDS[] = {0x00, 0x8D, 0x14, 0xA1, 0xC8, 0x20, 0x00, 0xAF, 0x12, 0x05, 0xB5};  // column 37 and page 5, in horizontal addressing

void setup() {
  Serial.begin(115200);
  pinMode(A4, OUTPUT);  // the direction doesn't matter once the hardware has the pins
  pinMode(A5, OUTPUT);
  digitalWrite(A4, HIGH);
  digitalWrite(A5, HIGH);
  TWSR = 0;  // only the prescaler can be written
  TWBR = 12;
  start();
  put(0x3C << 1);
  for (byte i = 0; i < sizeof COMMANDS; i++) put(COMMANDS[i]);
  Serial.println();
  stopNoWait();
  start();  // at once
  put(0x3C << 1);
  put(0x40);
  put(0xFF);
  Serial.println();
  stopNoWait();
  start();
  put(0x50 << 1);  // nobody is there, and it writes on
  put(0x12);
  put(0x34);
  stopNoWait();
  Serial.println();
  start();
  start();  // again, with no stop between
  Serial.println("done");
}
void loop() {}
