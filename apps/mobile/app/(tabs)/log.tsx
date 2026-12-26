import {
  MAX_DISHES_PER_ENTRY,
  MAX_PHOTOS_PER_ENTRY,
  normalizeMealDishes,
  type BarcodeAttachment,
  type MealSlot,
} from "@dishsense/shared";
import { AudioModule, RecordingPresets, useAudioRecorder } from "expo-audio";
import { CameraView, useCameraPermissions } from "expo-camera";
import * as ImagePicker from "expo-image-picker";
import {
  ExpoSpeechRecognitionModule,
  useSpeechRecognitionEvent,
} from "expo-speech-recognition";
import { useRef, useState } from "react";
import {
  Image,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import {
  dedupeAndMergeBarcode,
  mergeDictatedTranscript,
  removeBarcode,
  removePhotoAt,
  updateBarcodeServings,
} from "../../src/lib/entryPayloads";
import { submitMobileMealEntry } from "../../src/lib/mobileClient";
import { useMobileSession } from "../../src/lib/mobileSessionContext";
import { useMobileTheme } from "../../src/lib/mobileThemeContext";

export default function LogMealScreen() {
  const { colors } = useMobileTheme();
  const { isAdmin: canForceProcess, refresh } = useMobileSession();
  const [dishes, setDishes] = useState<string[]>([""]);
  const [activeDishIndex, setActiveDishIndex] = useState(0);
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
  const [undoDictationDishes, setUndoDictationDishes] = useState<string[] | null>(null);
  const dictationBaseRef = useRef("");
  const activeDishRef = useRef(0);

  const [cameraPerm, requestCameraPerm] = useCameraPermissions();
  const audioRecorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);

  useSpeechRecognitionEvent("result", (event) => {
    const transcript = event.results[0]?.transcript;
    if (transcript) {
      const targetIdx = activeDishRef.current;
      const merged = mergeDictatedTranscript(dictationBaseRef.current, transcript);
      setDishes((prev) =>
        prev.map((curr, idx) => (idx === Math.min(targetIdx, prev.length - 1) ? merged : curr)),
      );
    }
  });
  useSpeechRecognitionEvent("end", () => setListening(false));

  const hasDraft =
    dishes.some((d) => d.trim().length > 0) ||
    restaurant.trim().length > 0 ||
    barcodes.length > 0 ||
    photoUris.length > 0 ||
    Boolean(audioUri);

  const clearDraft = () => {
    if (listening) {
      ExpoSpeechRecognitionModule.stop();
      setListening(false);
    }
    setDishes([""]);
    setActiveDishIndex(0);
    activeDishRef.current = 0;
    setRestaurant("");
    setBarcodes([]);
    setPhotoUris([]);
    setAudioUri(undefined);
    setUndoDictationDishes(null);
    setFeedback("Draft cleared.");
  };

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
    const targetIdx = Math.min(activeDishIndex, Math.max(0, dishes.length - 1));
    activeDishRef.current = targetIdx;
    dictationBaseRef.current = dishes[targetIdx] ?? "";
    setUndoDictationDishes([...dishes]);
    setListening(true);
    ExpoSpeechRecognitionModule.start({ lang: "en-US", interimResults: true });
  };

  const handleUndoDictation = () => {
    if (undoDictationDishes === null) return;
    if (listening) {
      ExpoSpeechRecognitionModule.stop();
      setListening(false);
    }
    setDishes(undoDictationDishes);
    setUndoDictationDishes(null);
    setFeedback("Reverted last dictation.");
  };

  const startOrKeepVoiceMemo = async () => {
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

  const cancelVoiceMemo = async () => {
    if (!recording) return;
    try {
      await audioRecorder.stop();
    } catch {
      // Ignore stop errors during cancel
    }
    setRecording(false);
    setFeedback("Voice memo canceled.");
  };

  const pickPhoto = async () => {
    if (photoUris.length >= MAX_PHOTOS_PER_ENTRY) {
      setFeedback(`Maximum ${MAX_PHOTOS_PER_ENTRY} photos reached.`);
      return;
    }
    const perm = await ImagePicker.requestCameraPermissionsAsync();
    if (!perm.granted) {
      setFeedback("Camera permission denied.");
      return;
    }
    const result = await ImagePicker.launchCameraAsync({ quality: 0.9 });
    if (!result.canceled && result.assets[0]?.uri) {
      setPhotoUris((prev) => [...prev, result.assets[0]!.uri].slice(0, MAX_PHOTOS_PER_ENTRY));
      setFeedback("Meal photo attached.");
    }
  };

  const pickGalleryPhoto = async () => {
    const remaining = MAX_PHOTOS_PER_ENTRY - photoUris.length;
    if (remaining <= 0) {
      setFeedback(`Maximum ${MAX_PHOTOS_PER_ENTRY} photos reached.`);
      return;
    }
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ["images"],
      quality: 0.9,
      allowsMultipleSelection: true,
      selectionLimit: remaining,
    });
    if (!result.canceled && result.assets.length > 0) {
      const uris = result.assets.map((a) => a.uri).filter(Boolean);
      if (uris.length > 0) {
        setPhotoUris((prev) => [...prev, ...uris].slice(0, MAX_PHOTOS_PER_ENTRY));
        setFeedback(
          uris.length === 1
            ? "Gallery photo attached."
            : `${uris.length} gallery photos attached.`,
        );
      }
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
    const { text, dishes: structuredDishes } = normalizeMealDishes(dishes);
    if (!text && barcodes.length === 0 && photoUris.length === 0 && !audioUri) {
      setFeedback("Add a dish description, voice memo, barcode, or meal photo first.");
      return;
    }
    setSubmitting(true);
    setFeedback(null);
    try {
      const entry = await submitMobileMealEntry({
        text,
        dishes: structuredDishes,
        restaurant,
        mealSlot,
        barcodes,
        photoUris,
        audioUri,
        forceProcess: forceProcess && canForceProcess,
      });
      setDishes([""]);
      setActiveDishIndex(0);
      activeDishRef.current = 0;
      setRestaurant("");
      setBarcodes([]);
      setPhotoUris([]);
      setAudioUri(undefined);
      setUndoDictationDishes(null);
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
        <View style={styles.headerRow}>
          <View style={{ flex: 1 }}>
            <Text style={[styles.title, { color: colors.textPrimary }]}>Log a Meal</Text>
            <Text style={[styles.subtitle, { color: colors.textMuted }]}>
              Describe whole dishes naturally — we keep things like orange chicken together.
            </Text>
          </View>
          {hasDraft && (
            <Pressable
              onPress={clearDraft}
              style={[
                styles.clearDraftBtn,
                { borderColor: colors.border, backgroundColor: colors.surfaceMuted },
              ]}
            >
              <Text style={[styles.clearDraftText, { color: colors.textSecondary }]}>
                Clear draft
              </Text>
            </Pressable>
          )}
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

        <View style={{ gap: 6 }}>
          <Text style={[styles.fieldLabel, { color: colors.textSecondary }]}>
            Restaurant / brand (optional)
          </Text>
          <TextInput
            value={restaurant}
            onChangeText={setRestaurant}
            placeholder="e.g., Thai in Town, Chipotle, Tyson"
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
        </View>

        <View style={{ gap: 8 }}>
          <Text style={[styles.fieldLabel, { color: colors.textSecondary }]}>
            {dishes.length > 1 ? "Dishes" : "What did you eat?"}
          </Text>
          {dishes.map((dish, idx) => (
            <View key={idx} style={{ gap: 4 }}>
              {dishes.length > 1 && (
                <View style={styles.dishHeaderRow}>
                  <Text style={[styles.dishLabel, { color: colors.textMuted }]}>
                    Dish {idx + 1}
                  </Text>
                  <Pressable
                    accessibilityLabel={`Remove dish ${idx + 1}`}
                    onPress={() => {
                      setDishes((prev) => prev.filter((_, i) => i !== idx));
                      setActiveDishIndex((prev) => {
                        const next = prev === idx ? Math.max(0, idx - 1) : prev > idx ? prev - 1 : prev;
                        activeDishRef.current = next;
                        return next;
                      });
                    }}
                    style={[
                      styles.removeDishBtn,
                      { backgroundColor: colors.roseSoft, borderColor: colors.roseBorder },
                    ]}
                  >
                    <Text style={[styles.removeDishText, { color: colors.roseText }]}>
                      Remove ×
                    </Text>
                  </Pressable>
                </View>
              )}
              <TextInput
                multiline
                value={dish}
                onFocus={() => {
                  setActiveDishIndex(idx);
                  activeDishRef.current = idx;
                }}
                onChangeText={(nextVal) =>
                  setDishes((prev) => prev.map((curr, i) => (i === idx ? nextVal : curr)))
                }
                placeholder={
                  idx === 0
                    ? 'Dish 1 — e.g., "Chicken yellow curry with rice"'
                    : 'Next dish — e.g., "Mango sticky rice", side, or drink'
                }
                placeholderTextColor={colors.textMuted}
                style={[
                  idx === 0 ? styles.textArea : styles.dishInput,
                  {
                    backgroundColor: colors.surfaceMuted,
                    borderColor: colors.border,
                    color: colors.textPrimary,
                  },
                ]}
              />
            </View>
          ))}

          {dishes.length < MAX_DISHES_PER_ENTRY && (
            <Pressable
              onPress={() => {
                const nextIndex = dishes.length;
                setDishes((prev) => [...prev, ""]);
                setActiveDishIndex(nextIndex);
                activeDishRef.current = nextIndex;
              }}
              style={[
                styles.addDishBtn,
                { borderColor: colors.teal, backgroundColor: colors.tealSoft },
              ]}
            >
              <Text style={[styles.addDishText, { color: colors.tealText }]}>
                + Add another dish
              </Text>
            </Pressable>
          )}

          {undoDictationDishes !== null && !listening && (
            <Pressable
              onPress={handleUndoDictation}
              style={[
                styles.undoChip,
                { backgroundColor: colors.surfaceMuted, borderColor: colors.border },
              ]}
            >
              <Text style={[styles.undoChipText, { color: colors.tealText }]}>
                Undo dictation
              </Text>
            </Pressable>
          )}
        </View>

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
          {recording ? (
            <View style={[styles.recordingRow, { width: "48%" }]}>
              <Pressable
                style={[
                  styles.recordingBtn,
                  { backgroundColor: colors.tealSoft, borderColor: colors.teal },
                ]}
                onPress={() => void startOrKeepVoiceMemo()}
              >
                <Text style={[styles.toolBtnText, { color: colors.tealText }]}>Stop &amp; Keep</Text>
              </Pressable>
              <Pressable
                style={[
                  styles.recordingBtn,
                  { backgroundColor: colors.roseSoft, borderColor: colors.roseBorder },
                ]}
                onPress={() => void cancelVoiceMemo()}
              >
                <Text style={[styles.toolBtnText, { color: colors.roseText }]}>Cancel</Text>
              </Pressable>
            </View>
          ) : (
            <Pressable
              style={[styles.toolBtn, { backgroundColor: colors.surface, borderColor: colors.border }]}
              onPress={() => void startOrKeepVoiceMemo()}
            >
              <Text style={[styles.toolBtnText, { color: colors.textPrimary }]}>Voice Memo</Text>
            </Pressable>
          )}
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
              Take Photo ({photoUris.length}/{MAX_PHOTOS_PER_ENTRY})
            </Text>
          </Pressable>
          <Pressable
            style={[
              styles.toolBtn,
              { width: "100%", backgroundColor: colors.surface, borderColor: colors.border },
            ]}
            onPress={() => void pickGalleryPhoto()}
          >
            <Text style={[styles.toolBtnText, { color: colors.textPrimary }]}>
              Pick Photos from Gallery
            </Text>
          </Pressable>
        </View>

        {photoUris.length > 0 && (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.thumbRow}
          >
            {photoUris.map((uri, idx) => (
              <View key={`${uri}-${idx}`} style={styles.thumbWrap}>
                <Image source={{ uri }} style={[styles.thumbImg, { borderColor: colors.border }]} />
                <Pressable
                  accessibilityLabel={`Remove photo ${idx + 1}`}
                  onPress={() => setPhotoUris((prev) => removePhotoAt(prev, idx))}
                  style={[styles.thumbRemove, { backgroundColor: colors.roseText }]}
                >
                  <Text style={styles.thumbRemoveText}>×</Text>
                </Pressable>
              </View>
            ))}
          </ScrollView>
        )}

        {barcodes.length > 0 && (
          <View style={[styles.metaBox, { backgroundColor: colors.skySoft }]}>
            {barcodes.map((bc) => (
              <View key={bc.code} style={styles.barcodeRow}>
                <Text
                  numberOfLines={1}
                  style={[styles.metaText, { color: colors.skyText, flex: 1 }]}
                >
                  {bc.code} × {bc.servings}
                </Text>
                <View style={styles.stepperRow}>
                  <Pressable
                    accessibilityLabel={`Decrease servings for ${bc.code}`}
                    onPress={() => setBarcodes((prev) => updateBarcodeServings(prev, bc.code, -1))}
                    style={[
                      styles.stepBtn,
                      { backgroundColor: colors.surface, borderColor: colors.border },
                    ]}
                  >
                    <Text style={[styles.stepBtnText, { color: colors.textPrimary }]}>−</Text>
                  </Pressable>
                  <Pressable
                    accessibilityLabel={`Increase servings for ${bc.code}`}
                    onPress={() => setBarcodes((prev) => updateBarcodeServings(prev, bc.code, 1))}
                    style={[
                      styles.stepBtn,
                      { backgroundColor: colors.surface, borderColor: colors.border },
                    ]}
                  >
                    <Text style={[styles.stepBtnText, { color: colors.textPrimary }]}>+</Text>
                  </Pressable>
                  <Pressable
                    accessibilityLabel={`Remove barcode ${bc.code}`}
                    onPress={() => setBarcodes((prev) => removeBarcode(prev, bc.code))}
                    style={[
                      styles.stepBtn,
                      { backgroundColor: colors.roseSoft, borderColor: colors.roseBorder },
                    ]}
                  >
                    <Text style={[styles.stepBtnText, { color: colors.roseText }]}>×</Text>
                  </Pressable>
                </View>
              </View>
            ))}
          </View>
        )}

        {audioUri && (
          <View
            style={[
              styles.audioChip,
              { backgroundColor: colors.skySoft, borderColor: colors.border },
            ]}
          >
            <Text style={[styles.metaText, { color: colors.skyText, flex: 1 }]}>
              Voice memo ready for upload
            </Text>
            <Pressable
              onPress={() => {
                setAudioUri(undefined);
                setFeedback("Voice memo discarded.");
              }}
              style={[
                styles.discardBtn,
                { backgroundColor: colors.roseSoft, borderColor: colors.roseBorder },
              ]}
            >
              <Text style={[styles.discardBtnText, { color: colors.roseText }]}>Discard ×</Text>
            </Pressable>
          </View>
        )}

        {!canForceProcess && (
          <Text
            style={[
              styles.idleNote,
              { color: colors.textMuted, backgroundColor: colors.surfaceMuted },
            ]}
          >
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
  headerRow: { flexDirection: "row", alignItems: "flex-start", gap: 10 },
  clearDraftBtn: {
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  clearDraftText: { fontSize: 11, fontWeight: "600" },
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
    minHeight: 88,
    borderRadius: 16,
    borderWidth: 1,
    padding: 14,
    fontSize: 14,
    textAlignVertical: "top",
  },
  dishInput: {
    minHeight: 56,
    borderRadius: 14,
    borderWidth: 1,
    padding: 12,
    fontSize: 14,
    textAlignVertical: "top",
  },
  fieldLabel: { fontSize: 12, fontWeight: "600" },
  dishHeaderRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 2,
  },
  dishLabel: { fontSize: 11, fontWeight: "700" },
  removeDishBtn: {
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 9,
    paddingVertical: 2,
  },
  removeDishText: { fontSize: 11, fontWeight: "700" },
  addDishBtn: {
    alignSelf: "flex-start",
    borderRadius: 999,
    borderWidth: 1,
    borderStyle: "dashed",
    paddingHorizontal: 14,
    paddingVertical: 7,
  },
  addDishText: { fontSize: 12, fontWeight: "700" },
  undoChip: {
    alignSelf: "flex-start",
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 5,
  },
  undoChipText: { fontSize: 11, fontWeight: "600" },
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
  recordingRow: { flexDirection: "row", gap: 6 },
  recordingBtn: {
    flex: 1,
    borderRadius: 14,
    borderWidth: 1,
    paddingVertical: 12,
    alignItems: "center",
  },
  toolBtnText: { fontSize: 12, fontWeight: "600" },
  thumbRow: { gap: 10, paddingVertical: 2 },
  thumbWrap: { position: "relative" },
  thumbImg: { width: 72, height: 72, borderRadius: 12, borderWidth: 1 },
  thumbRemove: {
    position: "absolute",
    top: -6,
    right: -6,
    width: 22,
    height: 22,
    borderRadius: 11,
    alignItems: "center",
    justifyContent: "center",
  },
  thumbRemoveText: { color: "#FFFFFF", fontWeight: "700", fontSize: 14, lineHeight: 16 },
  metaBox: { padding: 10, borderRadius: 12, gap: 8 },
  barcodeRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  stepperRow: { flexDirection: "row", gap: 6 },
  stepBtn: {
    width: 28,
    height: 28,
    borderRadius: 8,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  stepBtnText: { fontSize: 15, fontWeight: "700" },
  audioChip: {
    flexDirection: "row",
    alignItems: "center",
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 8,
    gap: 8,
  },
  discardBtn: {
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  discardBtnText: { fontSize: 11, fontWeight: "700" },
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
