// Writes to a 16x2 character display (HD44780) with nothing but its pins, by its data sheet: four data lines, RS and E.
// The same wiring as Arduino's LiquidCrystal examples: RS on D12, E on D11, D4 to D7 on D5, D4, D3 and D2.
const int RS = 12;
const int E = 11;
const int DB4 = 5;
const int DB5 = 4;
const int DB6 = 3;
const int DB7 = 2;

void half(byte v) {
  digitalWrite(DB4, v & 1);
  digitalWrite(DB5, (v >> 1) & 1);
  digitalWrite(DB6, (v >> 2) & 1);
  digitalWrite(DB7, (v >> 3) & 1);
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
  pinMode(DB4, OUTPUT);
  pinMode(DB5, OUTPUT);
  pinMode(DB6, OUTPUT);
  pinMode(DB7, OUTPUT);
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
