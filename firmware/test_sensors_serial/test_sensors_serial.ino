/**
 * EnviroSense - Standalone Arduino IDE Serial Monitor Sensor Test
 *
 * Wiring:
 *   DHT22:
 *     VCC  -> ESP32 3.3V
 *     DATA -> GPIO4  (add 4.7k-10k pull-up to 3.3V if using bare 4-pin sensor)
 *     GND  -> GND
 *
 *   BH1750 (GY-302):
 *     VCC  -> ESP32 3.3V
 *     GND  -> GND
 *     SDA  -> GPIO21
 *     SCL  -> GPIO22
 *     ADDR -> Unconnected or GND (0x23) | VCC (0x5C)
 *
 * Libraries (Arduino IDE -> Library Manager):
 *   1. "DHT sensor library" by Adafruit (+ Adafruit Unified Sensor)
 *   2. "BH1750" by Christopher Laws
 *
 * Serial Monitor: 115200 baud
 */

#include <Arduino.h>
#include <Wire.h>
#include <DHT.h>
#include <BH1750.h>

constexpr uint8_t DHT_PIN = 4;
constexpr uint8_t DHT_TYPE = DHT22;

constexpr uint8_t I2C_SDA_PIN = 21;
constexpr uint8_t I2C_SCL_PIN = 22;

constexpr unsigned long SAMPLE_INTERVAL_MS = 3000;  // >= 2000 ms for DHT22

DHT dht(DHT_PIN, DHT_TYPE);
BH1750 lightMeter(0x23);

bool bh1750Ready = false;
uint32_t sampleCount = 0;

bool tryInitBH1750() {
  if (lightMeter.begin(BH1750::CONTINUOUS_HIGH_RES_MODE, 0x23, &Wire)) {
    delay(180);
    return true;
  }
  if (lightMeter.begin(BH1750::CONTINUOUS_HIGH_RES_MODE, 0x5C, &Wire)) {
    delay(180);
    return true;
  }
  return false;
}

void setup() {
  Serial.begin(115200);
  delay(1000);

  Serial.println();
  Serial.println(F("=========================================="));
  Serial.println(F("EnviroSense - Sensor Serial Monitor Test"));
  Serial.println(F("=========================================="));

  dht.begin();
  Serial.println(F("[INIT] DHT22 initialized on GPIO4"));

  Wire.begin(I2C_SDA_PIN, I2C_SCL_PIN);
  bh1750Ready = tryInitBH1750();
  if (bh1750Ready) {
    Serial.println(F("[INIT] BH1750 detected on I2C (GPIO21/GPIO22)"));
  } else {
    Serial.println(F("[WARN] BH1750 not detected (DHT22 will still be tested)."));
  }

  Serial.println(F("------------------------------------------"));
  delay(2000);  // Allow DHT22 first measurement to stabilize
}

void loop() {
  sampleCount++;

  float tempC = dht.readTemperature();
  float humPct = dht.readHumidity();
  bool dhtOk = !isnan(tempC) && !isnan(humPct) && tempC >= -40.0f && tempC <= 80.0f && humPct >= 0.0f && humPct <= 100.0f;

  if (!bh1750Ready) {
    bh1750Ready = tryInitBH1750();
  }

  float lux = -1.0f;
  bool bhOk = false;
  if (bh1750Ready) {
    lux = lightMeter.readLightLevel();
    bhOk = !isnan(lux) && lux >= 0.0f;
  }

  Serial.print(F("Sample #"));
  Serial.print(sampleCount);
  Serial.print(F(" | "));

  if (dhtOk) {
    Serial.print(F("Temp: "));
    Serial.print(tempC, 2);
    Serial.print(F(" C | Humidity: "));
    Serial.print(humPct, 2);
    Serial.print(F(" % | "));
  } else {
    Serial.print(F("DHT22: ERROR (check GPIO4/3.3V/GND) | "));
  }

  if (bhOk) {
    Serial.print(F("Light: "));
    Serial.print(lux, 2);
    Serial.println(F(" lux"));
  } else {
    Serial.println(F("BH1750: NOT DETECTED"));
  }

  delay(SAMPLE_INTERVAL_MS);
}
