/* Knob dimmer
   Turn the knob and the LED on D9 follows it.
   D9 also feeds a small filter (R1, C1). */
const int KNOB = A0;
const int LED = 9;
const int BUZZER = 7;   // not wired yet

int raw = 0;            // 0 to 1023
int duty = 0;           // 0 to 255

void setup() {
  Serial.begin(115200);
  pinMode(LED, OUTPUT);
  pinMode(BUZZER, OUTPUT);
}

void loop() {
  raw = analogRead(KNOB);
  duty = map(raw, 0, 1023, 0, 255);
  analogWrite(LED, duty);
  Serial.println(duty);
  delay(50);
}
