import type { BarcodeAttachment, MealSlot } from "@dishsense/shared";
import { AudioModule, RecordingPresets, useAudioRecorder } from "expo-audio";
import { CameraView, useCameraPermissions } from "expo-camera";
import * as ImagePicker from "expo-image-picker";
import {
  ExpoSpeechRecognitionModule,
  useSpeechRecognitionEvent,
} from "expo-speech-recognition";
import { useEffect, useState } from "react";
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { dedupeAndMergeBarcode } from "../../src/lib/entryPayloads";
import { isMobileFirebaseConfigured } from "../../src/lib/firebaseMobile";
import { bootstrapMobileAccount } from "../../src/lib/governance";
import { canForceProcessMeal } from "../../src/lib/governanceRules";
import { submitMobileMealEntry } from "../../src/lib/mobileClient";

export default function LogMealScreen() {
  const [text, setText] = useState("");
  const [restaurant, setRestaurant] = useState("");
  const [mealSlot, setMealSlot] = useState<MealSlot>("lunch");
  const [barcodes, setBarcodes] = useState<BarcodeAttachment[]>([]);
  const [photoUris, setPhotoUris] = useState<string[]>([]);
  const [audioUri, setAudioUri] = useState<string | undefined>();
  const [scannerOpen, setScannerOpen] = useState(false);
  const [listening, setListening] = useState(false);
  const [recording, setRecording] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [canForceProcess, setCanForceProcess] = useState(() => !isMobileFirebaseConfigured());

  useEffect(() => {
    if (!isMobileFirebaseConfigured()) return;
    let active = true;
    bootstrapMobileAccount()
      .then((res) => {
        if (active) setCanForceProcess(canForceProcessMeal(res?.account));
      })
      .catch(() => {
        if (active) setCanForceProcess(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const [cameraPerm, requestCameraPerm] = useCameraPermissions();
  const audioRecorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);

  useSpeechRecognitionEvent("result", (event) => {
    const transcript = event.results[0]?.transcript;
    if (transcript) {
      setText(transcript);
    }
  });
  useSpeechRecognitionEvent("end", () => setListening(false));

  const toggleLiveSpeech = async () => {
    if (listening) {
      ExpoSpeechRecognitionModule.stop();
      setListening(false);
      return;
    }
    const perm = await ExpoSpeechRecognitionModule.requestPermissionsAsync();
    if (!perm.granted) {
      setFeedback("Microphone/speech permission denied.");
      return;
    }
    setListening(true);
    ExpoSpeechRecognitionModule.start({ lang: "en-US", interimResults: true });
  };

  const toggleVoiceMemo = async () => {
    if (recording) {
      await audioRecorder.stop();
      setRecording(false);
      if (audioRecorder.uri) {
        setAudioUri(audioRecorder.uri);
        setFeedback("Voice memo attached for local Whisper transcription.");
      }
      return;
    }
    const perm = await AudioModule.requestRecordingPermissionsAsync();
    if (!perm.granted) {
      setFeedback("Audio recording permission denied.");
      return;
    }
    await audioRecorder.prepareToRecordAsync();
    audioRecorder.record();
    setRecording(true);
  };

  const pickPhoto = async () => {
    const perm = await ImagePicker.requestCameraPermissionsAsync();
    if (!perm.granted) {
      setFeedback("Camera permission denied.");
      return;
    }
    const result = await ImagePicker.launchCameraAsync({ quality: 0.9 });
    if (!result.canceled && result.assets[0]?.uri) {
      setPhotoUris((prev) => [...prev, result.assets[0]!.uri].slice(0, 4));
      setFeedback("Meal photo attached (compressed to <=1280px JPEG on upload).");
    }
  };

  const openBarcodeScanner = async () => {
    if (!cameraPerm?.granted) {
      const res = await requestCameraPerm();
      if (!res.granted) {
        setFeedback("Camera permission required for barcode scanning.");
        return;
      }
    }
    setScannerOpen(true);
  };

  const handleSubmit = async (forceProcess: boolean) => {
    if (!text.trim() && barcodes.length === 0 && photoUris.length === 0 && !audioUri) {
      setFeedback("Add a description, voice memo, barcode, or meal photo first.");
      return;
    }
    const entry = await submitMobileMealEntry({
      text,
      restaurant,
      mealSlot,
      barcodes,
      photoUris,
      audioUri,
      forceProcess: forceProcess && canForceProcess,
    });
    setText("");
    setRestaurant("");
    setBarcodes([]);
    setPhotoUris([]);
    setAudioUri(undefined);
    setFeedback(`Queued entry ${entry.id.slice(0, 8)} (${entry.loggedAtUtc})`);
  };

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <Text style={styles.title}>Capture Meal</Text>
      <View style={styles.slotRow}>
        {(["breakfast", "lunch", "dinner", "snack"] as MealSlot[]).map((slot) => (
          <Pressable
            key={slot}
            style={[styles.slotChip, mealSlot === slot && styles.slotChipActive]}
            onPress={() => setMealSlot(slot)}
          >
            <Text style={styles.slotText}>{slot}</Text>
          </Pressable>
        ))}
      </View>

      <TextInput
        multiline
        value={text}
        onChangeText={setText}
        placeholder='Speak or type: "Orange chicken and half chow mein"'
        placeholderTextColor="#64748b"
        style={styles.textArea}
      />

      <TextInput
        value={restaurant}
        onChangeText={setRestaurant}
        placeholder="Restaurant / brand (optional)"
        placeholderTextColor="#64748b"
        style={styles.input}
      />

      <View style={styles.actionGrid}>
        <Pressable style={styles.toolBtn} onPress={() => void toggleLiveSpeech()}>
          <Text style={styles.toolBtnText}>{listening ? "Stop Dictation" : "Live Voice-to-Text"}</Text>
        </Pressable>
        <Pressable style={styles.toolBtn} onPress={() => void toggleVoiceMemo()}>
          <Text style={styles.toolBtnText}>{recording ? "Stop Voice Memo" : "Record Voice Memo"}</Text>
        </Pressable>
        <Pressable style={styles.toolBtn} onPress={() => void openBarcodeScanner()}>
          <Text style={styles.toolBtnText}>Scan Barcode ({barcodes.length})</Text>
        </Pressable>
        <Pressable style={styles.toolBtn} onPress={() => void pickPhoto()}>
          <Text style={styles.toolBtnText}>Meal Photo ({photoUris.length})</Text>
        </Pressable>
      </View>

      {barcodes.length > 0 && (
        <View style={styles.metaBox}>
          {barcodes.map((bc) => (
            <Text key={bc.code} style={styles.metaText}>
              Barcode {bc.code} × {bc.servings} serving(s)
            </Text>
          ))}
        </View>
      )}
      {audioUri && <Text style={styles.metaText}>Voice memo ready for local Whisper upload</Text>}
      {feedback && <Text style={styles.feedback}>{feedback}</Text>}

      <View style={styles.submitRow}>
        {canForceProcess && (
          <Pressable style={styles.forceBtn} onPress={() => void handleSubmit(true)}>
            <Text style={styles.forceBtnText}>Process Now</Text>
          </Pressable>
        )}
        <Pressable style={styles.queueBtn} onPress={() => void handleSubmit(false)}>
          <Text style={styles.queueBtnText}>Queue Meal</Text>
        </Pressable>
      </View>

      <Modal visible={scannerOpen} animationType="slide">
        <View style={{ flex: 1, backgroundColor: "#000" }}>
          <CameraView
            style={{ flex: 1 }}
            barcodeScannerSettings={{
              barcodeTypes: ["ean13", "ean8", "upc_a", "upc_e"],
            }}
            onBarcodeScanned={({ data, type }) => {
              setBarcodes((prev) => dedupeAndMergeBarcode(prev, data, type));
              setScannerOpen(false);
              setFeedback(`Scanned barcode ${data}`);
            }}
          />
          <Pressable style={styles.closeScan} onPress={() => setScannerOpen(false)}>
            <Text style={styles.queueBtnText}>Close Scanner</Text>
          </Pressable>
        </View>
      </Modal>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#020617" },
  content: { padding: 16, gap: 12 },
  title: { color: "#f8fafc", fontSize: 20, fontWeight: "700" },
  slotRow: { flexDirection: "row", gap: 6 },
  slotChip: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "#334155",
    backgroundColor: "#0f172a",
    alignItems: "center",
  },
  slotChipActive: { borderColor: "#10b981", backgroundColor: "rgba(16,185,129,0.2)" },
  slotText: { color: "#e2e8f0", fontSize: 11, textTransform: "capitalize", fontWeight: "600" },
  textArea: {
    minHeight: 96,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: "#334155",
    backgroundColor: "#0f172a",
    color: "#ffffff",
    padding: 12,
    textAlignVertical: "top",
  },
  input: {
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "#334155",
    backgroundColor: "#0f172a",
    color: "#ffffff",
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  actionGrid: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  toolBtn: {
    width: "48%",
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "#334155",
    backgroundColor: "#0f172a",
    paddingVertical: 12,
    alignItems: "center",
  },
  toolBtnText: { color: "#e2e8f0", fontSize: 12, fontWeight: "600" },
  metaBox: { padding: 10, borderRadius: 10, backgroundColor: "#0f172a", gap: 4 },
  metaText: { color: "#7dd3fc", fontSize: 12 },
  feedback: { color: "#6ee7b7", fontSize: 12 },
  submitRow: { flexDirection: "row", gap: 10, marginTop: 6 },
  forceBtn: {
    flex: 1,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "#10b981",
    paddingVertical: 14,
    alignItems: "center",
  },
  forceBtnText: { color: "#6ee7b7", fontWeight: "700" },
  queueBtn: {
    flex: 1,
    borderRadius: 12,
    backgroundColor: "#059669",
    paddingVertical: 14,
    alignItems: "center",
  },
  queueBtnText: { color: "#ffffff", fontWeight: "700" },
  closeScan: {
    position: "absolute",
    bottom: 40,
    alignSelf: "center",
    backgroundColor: "#0f172a",
    paddingHorizontal: 24,
    paddingVertical: 12,
    borderRadius: 999,
  },
});
