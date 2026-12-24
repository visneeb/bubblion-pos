import { useCallback, useEffect, useRef, useState } from "react";
import { createBrowserImageIo } from "./browserImage";
import { ImageProblemError, imageProblemMessage } from "./domain/image";
import type { SourceType } from "./domain/image";
import { prepareImage, type PreparedImage } from "./domain/imageProcessing";

// Choosing a file only validates and shrinks it locally and makes a preview. Nothing is uploaded from here.
export function usePendingImage(allowed?: readonly SourceType[]) {
  const [image, setImage] = useState<PreparedImage | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [preparing, setPreparing] = useState(false);
  const [error, setError] = useState<string>();
  const latest = useRef(0);
  const previewRef = useRef<string | null>(null);

  const drop = useCallback(() => {
    latest.current++; // ignore any preparation still in flight
    if (previewRef.current) URL.revokeObjectURL(previewRef.current);
    previewRef.current = null;
    setImage(null);
    setPreview(null);
    setPreparing(false);
  }, []);

  useEffect(() => drop, [drop]); // free the preview when the field goes away

  const choose = useCallback(
    async (file: File) => {
      const mine = ++latest.current;
      setError(undefined);
      setPreparing(true);
      const io = createBrowserImageIo();
      try {
        const prepared = await prepareImage(file, io, allowed);
        if (mine !== latest.current) return; // cancelled or replaced meanwhile
        if (previewRef.current) URL.revokeObjectURL(previewRef.current);
        previewRef.current = URL.createObjectURL(prepared.blob);
        setImage(prepared);
        setPreview(previewRef.current);
      } catch (e) {
        if (mine !== latest.current) return;
        setError(
          e instanceof ImageProblemError
            ? imageProblemMessage(e.problem)
            : "This file is not a valid image.",
        );
      } finally {
        io.release();
        if (mine === latest.current) setPreparing(false);
      }
    },
    [allowed],
  );

  return { image, preview, preparing, error, choose, drop, setError };
}
