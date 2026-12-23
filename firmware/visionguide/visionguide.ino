/*
 * VisionGuide Edge — firmware ESP32 (groupe INTERCON, 4IA5)
 *
 * Passerelle PC --UART 115200--> trame 16x16 --> CNN int8 SUR LA CARTE --> vote --> buzzer, vibreur, LED
 *
 * Trame reçue   : 0xAA 0x55 | 256 pixels (0..127) | XOR des pixels            (259 octets)
 * Trame envoyée : $VG,n,xor,brute,decision,confiance_pm,distance_mm,distance_q,inference_us,l0,l1,l2,l3,l4
 *
 * Le même fichier est compilé pour la carte réelle (arduino-cli) et pour la carte virtuelle.
 */
#include <Arduino.h>
#include "model_inference.h"

// ---------------------------------------------------------------- câblage
constexpr uint8_t PIN_TRIG = 5;
constexpr uint8_t PIN_ECHO = 18;      // via un pont diviseur 1 k / 2 k : ECHO sort en 5 V
constexpr uint8_t PIN_BUZZER = 25;
constexpr uint8_t PIN_VIBREUR = 33;
constexpr uint8_t PIN_LED_VERTE = 26;
constexpr uint8_t PIN_LED_ORANGE = 27;
constexpr uint8_t PIN_LED_ROUGE = 14;

// ---------------------------------------------------------------- réglages
constexpr float SEUIL_CONFIANCE = 0.75f;
constexpr uint32_t PERIODE_SONAR_MS = 60;     // recommandation HC-SR04 : au moins 60 ms entre deux tirs
constexpr uint32_t CAMERA_PERDUE_MS = 1000;
constexpr float ARRET_CM = 50.0f;             // obstacle tout proche : jamais « voie libre »

enum Classe : uint8_t { LIBRE, ESCALIER, MUR, PERSONNE, AUTRE };
const char* const NOMS[5] = {"Voie libre", "Escalier", "Mur/Porte", "Personne/Obstacle", "AUTRE"};

// ---------------------------------------------------------------- alertes
struct Motif { uint16_t hz; uint16_t temps[4]; };   // marche, arrêt, marche, arrêt (ms)
const Motif MOTIFS[5] = {
    {0, {0, 0, 0, 0}},
    {2200, {90, 80, 90, 80}},      // escalier : aigu et rapide, le plus urgent
    {900, {260, 340, 260, 340}},   // mur / porte : grave et lent
    {1500, {90, 90, 90, 480}},     // personne / obstacle : double bip
    {600, {60, 940, 60, 940}},     // autre : rappel discret
};

struct Alerte {
  uint8_t classe = AUTRE;
  uint8_t etape = 0;
  uint32_t debut = 0;

  void choisir(uint8_t c) {
    if (c == classe) return;
    classe = c;
    etape = 0;
    debut = millis();
    digitalWrite(PIN_LED_VERTE, c == LIBRE);
    digitalWrite(PIN_LED_ORANGE, c == MUR || c == PERSONNE);
    digitalWrite(PIN_LED_ROUGE, c == ESCALIER);
    appliquer();
  }
  void actualiser() {
    const Motif& m = MOTIFS[classe];
    if (m.hz == 0 || millis() - debut < m.temps[etape]) return;
    debut = millis();
    etape = (etape + 1) & 3;
    appliquer();
  }
  void appliquer() {
    const Motif& m = MOTIFS[classe];
    const bool actif = m.hz != 0 && (etape & 1) == 0;
    if (actif) tone(PIN_BUZZER, m.hz);
    else noTone(PIN_BUZZER);
    digitalWrite(PIN_VIBREUR, actif && classe != AUTRE);
  }
} alerte;

// ---------------------------------------------------------------- réception des trames
struct Recepteur {
  int8_t pixels[VG_PIXELS];
  uint8_t xorCalcule = 0;
  uint16_t position = 0;
  uint8_t etat = 0;            // 0 : 0xAA, 1 : 0x55, 2 : pixels, 3 : contrôle
  uint32_t erreurs = 0;

  // Lit ce qui est arrivé sans jamais attendre ; vrai quand une trame valide est complète.
  bool lire() {
    while (Serial.available() > 0) {
      const uint8_t b = Serial.read();
      switch (etat) {
        case 0: etat = b == 0xAA; break;
        case 1: etat = b == 0x55 ? 2 : b == 0xAA; position = 0; xorCalcule = 0; break;
        case 2:
          if (b > 127) { etat = b == 0xAA; ++erreurs; break; }   // un pixel ne dépasse jamais 127
          pixels[position++] = (int8_t)b;
          xorCalcule ^= b;
          if (position == VG_PIXELS) etat = 3;
          break;
        default:
          etat = 0;
          if (b == xorCalcule) return true;
          ++erreurs;
      }
    }
    return false;
  }
} recepteur;

// ---------------------------------------------------------------- mesure de distance
// L'écho est chronométré par interruption : pulseIn() bloquerait la carte jusqu'à 25 ms par tir.
float distanceCm = 0;                // 0 : pas d'écho
volatile uint32_t echoDebut = 0;
volatile uint32_t echoDuree = 0;     // 0 : rien de nouveau

void IRAM_ATTR surEcho() {
  if (digitalRead(PIN_ECHO)) echoDebut = micros();
  else echoDuree = micros() - echoDebut;
}

void tirer() {
  digitalWrite(PIN_TRIG, LOW);
  delayMicroseconds(2);
  digitalWrite(PIN_TRIG, HIGH);
  delayMicroseconds(10);
  digitalWrite(PIN_TRIG, LOW);
}

// À appeler souvent. Sans obstacle, ECHO reste haut environ 38 ms (plus de 400 cm) : c'est « pas d'écho ».
bool lireDistance() {
  const uint32_t us = echoDuree;
  if (us == 0) return false;
  echoDuree = 0;
  const float cm = us * 0.01715f;
  distanceCm = cm < 400 ? cm : 0;
  return true;
}

int8_t distanceInt8(float cm) {
  if (cm <= 0 || cm >= 400) return 127;
  return (int8_t)(cm * 127.0f / 400.0f);
}

// ---------------------------------------------------------------- décision
uint8_t votes[3] = {AUTRE, AUTRE, AUTRE};
uint8_t tour = 0;
uint32_t trames = 0;
uint32_t derniereTrame = 0;

uint8_t voter(uint8_t c) {
  votes[tour] = c;
  tour = (tour + 1) % 3;
  if (votes[0] == votes[1] || votes[0] == votes[2]) return votes[0];
  if (votes[1] == votes[2]) return votes[1];
  return AUTRE;                      // trois avis différents : prudence
}

void traiterTrame() {
  int8_t logits[5];
  const int8_t distance = distanceInt8(distanceCm);
  const unsigned long t0 = micros();
  vg_infer(recepteur.pixels, distance, logits);
  const unsigned long duree = micros() - t0;

  float confiance;
  const uint8_t brute = vg_decide(logits, &confiance);
  uint8_t decision = voter(confiance >= SEUIL_CONFIANCE ? brute : (uint8_t)AUTRE);
  if (decision == LIBRE && distanceCm > 0 && distanceCm < ARRET_CM) decision = AUTRE;
  alerte.choisir(decision);

  derniereTrame = millis();
  Serial.printf("$VG,%lu,%u,%u,%u,%d,%d,%d,%lu,%d,%d,%d,%d,%d\n", (unsigned long)++trames, recepteur.xorCalcule, brute, decision,
                (int)(confiance * 1000), (int)(distanceCm * 10), distance, duree, logits[0], logits[1], logits[2], logits[3], logits[4]);
}

// ---------------------------------------------------------------- programme
void setup() {
  Serial.setRxBufferSize(1024);      // le tampon par défaut (256) est plus petit qu'une trame (259)
  Serial.begin(115200);
  pinMode(PIN_TRIG, OUTPUT);
  pinMode(PIN_ECHO, INPUT);
  attachInterrupt(digitalPinToInterrupt(PIN_ECHO), surEcho, CHANGE);
  for (uint8_t p : {PIN_BUZZER, PIN_VIBREUR, PIN_LED_VERTE, PIN_LED_ORANGE, PIN_LED_ROUGE}) pinMode(p, OUTPUT);

  // Auto-test : la carte doit retrouver exactement les logits calculés par Python.
  int8_t logits[5];
  vg_infer(VG_TEST_IMAGE, VG_TEST_DISTANCE, logits);
  const bool ok = memcmp(logits, VG_TEST_LOGITS, 5) == 0;
  Serial.printf("VisionGuide Edge | modele %s | auto-test %s\n", VG_MODEL_VERSION, ok ? "OK (C == Python)" : "ECHEC");
  while (!ok) {                      // un modèle corrompu ne doit jamais guider quelqu'un
    digitalWrite(PIN_LED_ROUGE, !digitalRead(PIN_LED_ROUGE));
    delay(100);
  }
}

void loop() {
  static uint32_t dernierTir = 0;
  static bool echoRecu = false;

  if (lireDistance()) echoRecu = true;
  if (recepteur.lire()) traiterTrame();

  if (millis() - dernierTir >= PERIODE_SONAR_MS) {
    dernierTir = millis();
    if (!echoRecu) distanceCm = 0;   // capteur débranché ou muet
    echoRecu = false;
    tirer();
    // Caméra muette : le capteur à ultrasons garde seul la protection de base.
    if (millis() - derniereTrame > CAMERA_PERDUE_MS) alerte.choisir(distanceCm > 0 && distanceCm < 120 ? MUR : AUTRE);
  }

  alerte.actualiser();
  delay(1);
}
