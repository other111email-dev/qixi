// The LED is on while the button is held down, and each press is counted.
const int BUTTON = 2;  // GP2, to ground when pressed
const int LED = 16;    // GP16

int presses = 0;
bool wasDown = false;

void setup() {
  pinMode(BUTTON, INPUT_PULLUP);
  pinMode(LED, OUTPUT);
  Serial.begin(115200);
}

void loop() {
  bool down = digitalRead(BUTTON) == LOW;
  digitalWrite(LED, down);
  if (down && !wasDown) {
    presses++;
    Serial.print("press ");
    Serial.println(presses);
  }
  wasDown = down;
  delay(10);  // a button's contacts bounce for a few ms
}
