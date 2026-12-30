// A pin interrupt (batch 44 F): counts falling edges on D2 and says how many after 3 ms.
volatile unsigned n = 0;
void count() { n++; }
void setup() {
  Serial.begin(115200);
  attachInterrupt(digitalPinToInterrupt(2), count, FALLING);
  delay(3);
  detachInterrupt(digitalPinToInterrupt(2));
  Serial.print("edges=");
  Serial.println(n);
}
void loop() {}
