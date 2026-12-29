// Keeps a small plate between 37 and 40 °C: a resistor on D9 warms it, a TMP36 on A0 feels it (10 mV for each degree,
// 0.5 V at 0 °C, its data sheet).
const float COOL = 37.0, WARM = 40.0;
bool heating = true;

void setup() {
  Serial.begin(9600);
  pinMode(9, OUTPUT);
  pinMode(LED_BUILTIN, OUTPUT);
}

void loop() {
  float celsius = (analogRead(A0) * 5.0 / 1024.0 - 0.5) * 100.0;
  if (celsius > WARM) heating = false;
  if (celsius < COOL) heating = true;
  digitalWrite(9, heating);
  digitalWrite(LED_BUILTIN, heating);
  Serial.print(celsius, 1);
  Serial.println(heating ? " C, heating" : " C, off");
  delay(500);
}
