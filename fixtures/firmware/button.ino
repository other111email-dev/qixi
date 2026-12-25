// A button to ground with the chip's own pull-up (batch 44 F, case 2): says every change it sees.
const byte BUTTON = 2;
int before = -1;
void setup() {
  Serial.begin(115200);
  pinMode(BUTTON, INPUT_PULLUP);
}
void loop() {
  int now = digitalRead(BUTTON);
  if (now != before) {
    Serial.println(now == LOW ? "pressed" : "open");
    before = now;
  }
  delayMicroseconds(100);
}
