/* For the tests of the servo and the buzzer (D0532, D0533), with the Arduino core alone, so its .hex can be here:
   the knob sets the pulse on D9 (500 to 2500 us, every 20 ms); D8 plays 440 Hz, and 880 Hz with the knob past half. */
void setup() {
  pinMode(9, OUTPUT);
  pinMode(8, OUTPUT);
}

int pitch = 0;

void loop() {
  unsigned long begin = micros();
  int raw = analogRead(A0);
  int want = raw > 511 ? 880 : 440;
  if (want != pitch) tone(8, pitch = want);
  volatile unsigned int width = 500 + (long)raw * 2000 / 1023;
  digitalWrite(9, HIGH);       // width is volatile, so that it is worked out before this, not after
  delayMicroseconds(width);
  digitalWrite(9, LOW);
  while (micros() - begin < 20000) { }
}
