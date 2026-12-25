// A pin driving an LED (batch 44 F, case 3): D8 high after 1 ms, low again after 2 ms more.
void setup() {
  Serial.begin(115200);
  pinMode(8, OUTPUT);
  delay(1);
  digitalWrite(8, HIGH);
  delay(2);
  digitalWrite(8, LOW);
  Serial.println("done");
}
void loop() {}
