import type { BarcodeAttachment, MealSlot } from "@dishsense/shared";
import { AudioModule, RecordingPresets, useAudioRecorder } from "expo-audio";
import { CameraView, useCameraPermissions } from "expo-camera";
import * as ImagePicker from "expo-image-picker";
import {
  ExpoSpeechRecognitionModule,
  useSpeechRecognitionEvent,
} from "expo-speech-recognition";
import { useState } from "react";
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
import { submitMobileMealEntry } from "../../src/lib/mobileClient";
import { useMobileSession } from "../../src/lib/mobileSessionContext";
import { useMobileTheme } from "../../src/lib/mobileThemeContext";

export default function LogMealScreen() {
  const { colors } = useMobileTheme();
  const { isAdmin: canForceProcess, refresh } = useMobileSession();
  const [text, setText] = useState("");
  const [restaurant, setRestaurant] = useState("");
  const [mealSlot, setMealSlot] = useState<MealSlot>("lunch");
  const [barcodes, setBarcodes] = useState<BarcodeAttachment[]>([]);
  const [photoUris, setPhotoUris] = useState<string[]>([]);
  const [audioUri, setAudioUri] = useState<string | undefined>();
  const [scannerOpen, setScannerOpen] = useState(false);
  const [listening, setListening] = useState(false);
  const [recording, setRecording] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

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
        setFeedback("Voice memo attached for local transcription.");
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
      setFeedback("Meal photo attached.");
    }
  };

  const pickGalleryPhoto = async () => {
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ["images"],
      quality: 0.9,
    });
    if (!result.canceled && result.assets[0]?.uri) {
      setPhotoUris((prev) => [...prev, result.assets[0]!.uri].slice(0, 4));
      setFeedback("Gallery photo attached.");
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
    setSubmitting(true);
    setFeedback(null);
    try {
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
      await refresh();
      setFeedback(
        forceProcess && canForceProcess
          ? `Saved meal (${entry.id.slice(0, 8)}) for immediate analysis.`
          : `Saved meal (${entry.id.slice(0, 8)}) — analyzes when PC is idle.`,
      );
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : "Could not save meal.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <ScrollView
      style={[styles.container, { backgroundColor: colors.canvas }]}
      contentContainerStyle={styles.content}
    >
      <View
        style={[
          styles.card,
          { backgroundColor: colors.surface, borderColor: colors.border },
        ]}
      >
        <View>
          <Text style={[styles.title, { color: colors.textPrimary }]}>Log a Meal</Text>
          <Text style={[styles.subtitle, { color: colors.textMuted }]}>
            Describe whole dishes naturally — we keep things like orange chicken together.
          </Text>
        </View>

        <View
          style={[
            styles.slotRow,
            { backgroundColor: colors.surfaceMuted, borderColor: colors.border },
          ]}
        >
          {(["breakfast", "lunch", "dinner", "snack"] as MealSlot[]).map((slot) => {
            const active = mealSlot === slot;
            return (
              <Pressable
                key={slot}
                style={[
                  styles.slotChip,
                  active && { backgroundColor: colors.surface, borderColor: colors.border },
                ]}
                onPress={() => setMealSlot(slot)}
              >
                <Text
                  style={[
                    styles.slotText,
                    { color: active ? colors.tealText : colors.textSecondary },
                  ]}
                >
                  {slot}
                </Text>
              </Pressable>
            );
          })}
        </View>

        <TextInput
          multiline
          value={text}
          onChangeText={setText}
          placeholder='Example: "Orange chicken and half super greens with 20 oz water"'
          placeholderTextColor={colors.textMuted}
          style={[
            styles.textArea,
            {
              backgroundColor: colors.surfaceMuted,
              borderColor: colors.border,
              color: colors.textPrimary,
            },
          ]}
        />

        <TextInput
          value={restaurant}
          onChangeText={setRestaurant}
          placeholder="Restaurant / brand (optional)"
          placeholderTextColor={colors.textMuted}
          style={[
            styles.input,
            {
              backgroundColor: colors.surfaceMuted,
              borderColor: colors.border,
              color: colors.textPrimary,
            },
          ]}
        />

        <View style={styles.actionGrid}>
          <Pressable
            style={[
              styles.toolBtn,
              { backgroundColor: colors.surface, borderColor: colors.border },
              listening && { backgroundColor: colors.tealSoft, borderColor: colors.teal },
            ]}
            onPress={() => void toggleLiveSpeech()}
          >
            <Text style={[styles.toolBtnText, { color: listening ? colors.tealText : colors.textPrimary }]}>
              {listening ? "Stop Dictation" : "Live Dictation"}
            </Text>
          </Pressable>
          <Pressable
            style={[
              styles.toolBtn,
              { backgroundColor: colors.surface, borderColor: colors.border },
              recording && { backgroundColor: colors.roseSoft, borderColor: colors.roseBorder },
            ]}
            onPress={() => void toggleVoiceMemo()}
          >
            <Text style={[styles.toolBtnText, { color: recording ? colors.roseText : colors.textPrimary }]}>
              {recording ? "Stop Memo" : "Voice Memo"}
            </Text>
          </Pressable>
          <Pressable
            style={[styles.toolBtn, { backgroundColor: colors.surface, borderColor: colors.border }]}
            onPress={() => void openBarcodeScanner()}
          >
            <Text style={[styles.toolBtnText, { color: colors.textPrimary }]}>
              Scan Barcode ({barcodes.length})
            </Text>
          </Pressable>
          <Pressable
            style={[styles.toolBtn, { backgroundColor: colors.surface, borderColor: colors.border }]}
            onPress={() => void pickPhoto()}
          >
            <Text style={[styles.toolBtnText, { color: colors.textPrimary }]}>
              Take Photo ({photoUris.length})
            </Text>
          </Pressable>
          <Pressable
            style={[styles.toolBtn, { width: "100%", backgroundColor: colors.surface, borderColor: colors.border }]}
            onPress={() => void pickGalleryPhoto()}
          >
            <Text style={[styles.toolBtnText, { color: colors.textPrimary }]}>
              Pick Photo from Gallery
            </Text>
          </Pressable>
        </View>

        {barcodes.length > 0 && (
          <View style={[styles.metaBox, { backgroundColor: colors.skySoft }]}>
            {barcodes.map((bc) => (
              <Text key={bc.code} style={[styles.metaText, { color: colors.skyText }]}>
                Barcode {bc.code} × {bc.servings} serving(s)
              </Text>
            ))}
          </View>
        )}
        {audioUri && (
          <Text style={[styles.metaText, { color: colors.skyText }]}>
            Voice memo ready for upload
          </Text>
        )}

        {!canForceProcess && (
          <Text style={[styles.idleNote, { color: colors.textMuted, backgroundColor: colors.surfaceMuted }]}>
            Your meal will be analyzed automatically next time the PC is idle.
          </Text>
        )}

        {feedback && (
          <View style={[styles.feedbackBox, { backgroundColor: colors.tealSoft }]}>
            <Text style={[styles.feedback, { color: colors.tealText }]}>{feedback}</Text>
          </View>
        )}

        <View style={styles.submitRow}>
          {canForceProcess && (
            <Pressable
              disabled={submitting}
              style={[
                styles.forceBtn,
                { borderColor: colors.teal, backgroundColor: colors.tealSoft },
                submitting && { opacity: 0.6 },
              ]}
              onPress={() => void handleSubmit(true)}
            >
              <Text style={[styles.forceBtnText, { color: colors.tealText }]}>
                {submitting ? "Saving..." : "Process Now"}
              </Text>
            </Pressable>
          )}
          <Pressable
            disabled={submitting}
            style={[
              styles.queueBtn,
              { backgroundColor: colors.teal },
              submitting && { opacity: 0.6 },
            ]}
            onPress={() => void handleSubmit(false)}
          >
            <Text style={styles.queueBtnText}>{submitting ? "Saving..." : "Save Meal"}</Text>
          </Pressable>
        </View>
      </View>

      <Modal visible={scannerOpen} animationType="slide">
        <View style={{ flex: 1, backgroundColor: "#000000" }}>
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
          <Pressable
            style={[styles.closeScan, { backgroundColor: colors.surface }]}
            onPress={() => setScannerOpen(false)}
          >
            <Text style={{ color: colors.textPrimary, fontWeight: "700" }}>Close Scanner</Text>
          </Pressable>
        </View>
      </Modal>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  content: { padding: 16, paddingBottom: 28 },
  card: {
    borderRadius: 24,
    borderWidth: 1,
    padding: 18,
    gap: 14,
  },
  title: { fontSize: 22, fontWeight: "700" },
  subtitle: { fontSize: 12, marginTop: 2, lineHeight: 17 },
  slotRow: {
    flexDirection: "row",
    borderRadius: 14,
    borderWidth: 1,
    padding: 3,
    gap: 3,
  },
  slotChip: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: 11,
    borderWidth: 1,
    borderColor: "transparent",
    alignItems: "center",
  },
  slotText: { fontSize: 12, textTransform: "capitalize", fontWeight: "600" },
  textArea: {
    minHeight: 104,
    borderRadius: 16,
    borderWidth: 1,
    padding: 14,
    fontSize: 14,
    textAlignVertical: "top",
  },
  input: {
    borderRadius: 14,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 11,
    fontSize: 14,
  },
  actionGrid: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  toolBtn: {
    width: "48%",
    borderRadius: 14,
    borderWidth: 1,
    paddingVertical: 12,
    alignItems: "center",
  },
  toolBtnText: { fontSize: 12, fontWeight: "600" },
  metaBox: { padding: 10, borderRadius: 12, gap: 4 },
  metaText: { fontSize: 12, fontWeight: "500" },
  idleNote: { fontSize: 11, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 12 },
  feedbackBox: { borderRadius: 12, paddingHorizontal: 12, paddingVertical: 9 },
  feedback: { fontSize: 12, fontWeight: "600" },
  submitRow: { flexDirection: "row", gap: 10, marginTop: 2 },
  forceBtn: {
    flex: 1,
    borderRadius: 999,
    borderWidth: 1,
    paddingVertical: 14,
    alignItems: "center",
  },
  forceBtnText: { fontWeight: "700", fontSize: 14 },
  queueBtn: {
    flex: 1,
    borderRadius: 999,
    paddingVertical: 14,
    alignItems: "center",
  },
  queueBtnText: { color: "#FFFFFF", fontWeight: "700", fontSize: 14 },
  closeScan: {
    position: "absolute",
    bottom: 40,
    alignSelf: "center",
    paddingHorizontal: 24,
    paddingVertical: 12,
    borderRadius: 999,
  },
});
