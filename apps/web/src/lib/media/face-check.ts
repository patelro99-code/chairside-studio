import "server-only";
import { spend } from "@/lib/ai-spend";
import { awsConfigured } from "@/lib/integrations";

export interface FaceCheck {
  provider: "rekognition" | "manual";
  faces: number | null;
  /** Bounding boxes as fractions, to pre-fill redaction boxes. */
  boxes: Array<{ x: number; y: number; w: number; h: number; eyes?: boolean }>;
  checkedAt: string;
}

/**
 * Detects faces in the EDITED image so a clinician can see if anything
 * identifiable survived cropping. Live: AWS Rekognition DetectFaces in
 * eu-west-2 (image bytes sent, nothing stored by AWS). Sandbox: no automated
 * check; the clinician's manual confirmation is required either way.
 */
export async function detectFaces(bytes: Uint8Array, practiceId: string): Promise<FaceCheck> {
  const checkedAt = new Date().toISOString();
  if (!awsConfigured()) return { provider: "manual", faces: null, boxes: [], checkedAt };
  try {
    const { RekognitionClient, DetectFacesCommand } = await import("@aws-sdk/client-rekognition");
    const client = new RekognitionClient({ region: process.env.AWS_REGION ?? "eu-west-2" });
    const res = await spend({ practiceId, kind: "vision", provider: "rekognition", cost: "vision" }, () => client.send(new DetectFacesCommand({ Image: { Bytes: bytes }, Attributes: ["DEFAULT"] })));
    const boxes = (res.FaceDetails ?? [])
      .filter((f) => (f.Confidence ?? 0) > 80 && f.BoundingBox)
      .map((f) => ({ x: f.BoundingBox!.Left ?? 0, y: f.BoundingBox!.Top ?? 0, w: f.BoundingBox!.Width ?? 0, h: f.BoundingBox!.Height ?? 0 }));
    return { provider: "rekognition", faces: boxes.length, boxes, checkedAt };
  } catch (err) {
    console.error("face check failed", (err as Error).name);
    return { provider: "manual", faces: null, boxes: [], checkedAt };
  }
}
