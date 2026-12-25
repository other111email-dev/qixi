/* Nano knob
   Turn the knob on A6 and the LED on D9 follows it.
   A6 is a pin the Uno doesn't have: it only reads voltages. */
const int KNOB = A6;
const int LED = 9;

int raw = 0;            // 0 to 1023

void setup() {
  pinMode(LED, OUTPUT);
}

void loop() {
  raw = analogRead(KNOB);
  analogWrite(LED, raw / 4);
  delay(20);
}
