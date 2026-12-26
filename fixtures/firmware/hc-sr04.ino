// Asks an HC-SR04 how far it is ten times a second: trigger on D9, echo on D10. Its data sheet: µs / 58 = cm.
const int TRIG = 9;
const int ECHO = 10;

void setup() {
  Serial.begin(9600);
  pinMode(TRIG, OUTPUT);
  pinMode(ECHO, INPUT);
}

void loop() {
  digitalWrite(TRIG, LOW);
  delayMicroseconds(2);
  digitalWrite(TRIG, HIGH);
  delayMicroseconds(10);
  digitalWrite(TRIG, LOW);
  unsigned long us = pulseIn(ECHO, HIGH, 30000);
  if (us == 0) {
    Serial.println("nothing");
  } else {
    Serial.print(us / 58.0, 1);
    Serial.println(" cm");
  }
  delay(100);
}
