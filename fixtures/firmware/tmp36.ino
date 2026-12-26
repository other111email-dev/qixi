// Reads a TMP36 on A0 twice a second: 10 mV for each degree, 0.5 V at 0 °C (its data sheet).
void setup() {
  Serial.begin(9600);
  pinMode(LED_BUILTIN, OUTPUT);
}

void loop() {
  float volts = analogRead(A0) * 5.0 / 1024.0;
  float celsius = (volts - 0.5) * 100.0;
  Serial.print(celsius, 1);
  Serial.println(" C");
  digitalWrite(LED_BUILTIN, celsius > 30.0);
  delay(500);
}
