import * as ImageManipulator from "expo-image-manipulator";
import { MAX_MOBILE_PHOTO_WIDTH, MOBILE_PHOTO_JPEG_QUALITY } from "./entryPayloads";

export async function compressMobileMealPhoto(uri: string): Promise<{ uri: string; width: number; height: number }> {
  const result = await ImageManipulator.manipulateAsync(
    uri,
    [{ resize: { width: MAX_MOBILE_PHOTO_WIDTH } }],
    { compress: MOBILE_PHOTO_JPEG_QUALITY, format: ImageManipulator.SaveFormat.JPEG },
  );
  return { uri: result.uri, width: result.width, height: result.height };
}
