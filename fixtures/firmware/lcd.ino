// Writes to a 16x2 character display (HD44780) with nothing but its pins, by its data sheet: four data lines, RS and E.
// The same wiring as Arduino's LiquidCrystal examples: RS on D12, E on D11, D4 to D7 on D5, D4, D3 and D2.
const int RS = 12, E = 11;
const int DATA[4] = {5, 4, 3, 2};

void half(byte v) {
  for (int i = 0; i < 4; i++) digitalWrite(DATA[i], (v >> i) & 1);
  digitalWrite(E, HIGH);
  delayMicroseconds(1);
  digitalWrite(E, LOW);
  delayMicroseconds(100);  // it needs 37 µs
}
void send(byte v, bool letter) {
  digitalWrite(RS, letter);
  half(v >> 4);
  half(v & 15);
}
void clearIt() {
  send(0x01, false);
  delay(2);
}
void at(byte column, byte row) { send(0x80 | (row ? 0x40 : 0) | column, false); }
void say(const char *text) {
  while (*text) send(*text++, true);
}

// A heart of our own, as character 0.
const byte HEART[8] = {0b00000, 0b01010, 0b11111, 0b11111, 0b01110, 0b00100, 0b00000, 0b00000};

void setup() {
  pinMode(RS, OUTPUT);
  pinMode(E, OUTPUT);
  for (int i = 0; i < 4; i++) pinMode(DATA[i], OUTPUT);
  delay(50);  // after power it needs a moment
  half(3);    // three times "8 bits", then "4 bits": works from whatever state it is in
  delay(5);
  half(3);
  delay(5);
  half(3);
  half(2);
  send(0x28, false);  // 4 bits, 2 lines
  send(0x0C, false);  // on, no cursor
  clearIt();
  send(0x06, false);  // write to the right
  send(0x40, false);
  for (int i = 0; i < 8; i++) send(HEART[i], true);
  at(0, 0);
  say("Hello, Qixi ");
  send(0, true);
}

void loop() {
  at(0, 1);
  say("up ");
  unsigned long s = millis() / 1000;
  send('0' + s / 10 % 10, true);
  send('0' + s % 10, true);
  say(" s");
  delay(200);
}
