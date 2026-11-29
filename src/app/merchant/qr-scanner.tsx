"use client";

import { useCallback, useEffect, useRef, useState, type Ref } from "react";
import { BrowserQRCodeReader, type IScannerControls } from "@zxing/browser";
import { AlertIcon, KeyboardIcon, ScanIcon, SpinnerIcon, SwitchCameraIcon } from "./icons";
import { haptics } from "./haptics";
import styles from "./merchant.module.css";

type Props = {
  /** Texto leído del QR, sin interpretar. */
  onCode: (value: string) => void;
  /** Cerrar el escáner y volver a escribir el código. */
  onManual: () => void;
  /** Cerrar el escáner sin validar nada. */
  onCancel: () => void;
  headingRef?: Ref<HTMLHeadingElement>;
};

function cameraMessage(cause: unknown) {
  const name = cause instanceof DOMException ? cause.name : "";
  if (name === "NotAllowedError" || name === "SecurityError") return { title: "La cámara está bloqueada", text: "El navegador no tiene permiso para usar la cámara. Podés escribir el código ahora mismo, o habilitar la cámara desde el candado de la barra de direcciones y volver a intentar." };
  if (name === "NotFoundError" || name === "DevicesNotFoundError" || name === "OverconstrainedError") return { title: "No encontramos una cámara", text: "Este dispositivo no tiene una cámara disponible. Escribí el código que figura debajo del QR del cliente." };
  if (name === "NotReadableError" || name === "TrackStartError" || name === "AbortError") return { title: "La cámara está ocupada", text: "Otra aplicación la está usando. Cerrala y volvé a intentar, o escribí el código." };
  return { title: "No pudimos abrir la cámara", text: "Volvé a intentar o escribí el código que figura debajo del QR del cliente." };
}

/**
 * Escáner de QR. Se abre con la cámara ya encendida (sin un toque extra) y, si la cámara falla o no hay permiso,
 * deja a un toque la alternativa de escribir el código.
 */
export function QrScanner({ onCode, onManual, onCancel, headingRef }: Props) {
  const video = useRef<HTMLVideoElement>(null);
  const controls = useRef<IScannerControls | null>(null);
  const attempt = useRef(0);
  const onCodeRef = useRef(onCode);
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [deviceId, setDeviceId] = useState("");
  const [state, setState] = useState<"starting" | "scanning" | "paused" | "error">("starting");
  const [problem, setProblem] = useState<{ title: string; text: string } | null>(null);

  useEffect(() => { onCodeRef.current = onCode; }, [onCode]);

  const release = useCallback(() => {
    attempt.current += 1;
    controls.current?.stop();
    controls.current = null;
  }, []);

  const start = useCallback(async (requestedDeviceId?: string) => {
    release();
    const current = attempt.current;
    setProblem(null);
    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
      setProblem({ title: "La cámara no está disponible", text: "Este navegador no permite usar la cámara en esta página. Escribí el código que figura debajo del QR del cliente." });
      setState("error");
      return;
    }
    if (!video.current) return;
    setState("starting");
    try {
      const reader = new BrowserQRCodeReader();
      const started = await reader.decodeFromVideoDevice(requestedDeviceId, video.current, (result, _error, readerControls) => {
        if (!result || current !== attempt.current) return;
        attempt.current += 1;
        readerControls.stop();
        controls.current = null;
        haptics.scan();
        onCodeRef.current(result.getText());
      });
      // Si mientras se abría la cámara se cerró el escáner (o se pidió otra cámara), se apaga esta.
      if (current !== attempt.current) { started.stop(); return; }
      controls.current = started;
      setState("scanning");
      setDeviceId(requestedDeviceId ?? "");
      BrowserQRCodeReader.listVideoInputDevices().then((found) => { if (current === attempt.current) setDevices(found); }).catch(() => undefined);
    } catch (cause) {
      if (current !== attempt.current) return;
      setProblem(cameraMessage(cause));
      setState("error");
    }
  }, [release]);

  useEffect(() => {
    // La cámara se enciende al abrir el escáner: es lo único que la persona vino a hacer en esta pantalla.
    const timer = window.setTimeout(() => { void start(); }, 0);
    const onVisibility = () => {
      if (document.hidden) { release(); setState((value) => value === "error" ? value : "paused"); }
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => { window.clearTimeout(timer); document.removeEventListener("visibilitychange", onVisibility); release(); };
  }, [start, release]);

  const scanning = state === "scanning";

  return <section className={styles.scanner} aria-labelledby="scanner-title">
    <h1 id="scanner-title" ref={headingRef} tabIndex={-1} className={styles.screenTitle}>Escaneá el QR del cliente</h1>
    <p className={styles.lead}>Pedile que abra su cupón y apuntá la cámara al código. Se lee solo.</p>

    <div className={styles.cameraFrame} data-scanning={scanning}>
      <video ref={video} muted playsInline aria-label="Vista de la cámara" />
      {scanning && <span className={styles.cameraGuide} aria-hidden="true"><i /></span>}
      {state === "starting" && <p className={styles.cameraStatus} role="status"><SpinnerIcon className={styles.spin} />Abriendo la cámara…</p>}
      {state === "paused" && <p className={styles.cameraStatus} role="status">Cámara en pausa</p>}
    </div>

    {problem && <div className={styles.notice} data-kind="error" role="alert"><AlertIcon /><div><strong>{problem.title}</strong>{problem.text}</div></div>}

    <div className={styles.scannerActions}>
      {(state === "error" || state === "paused") && <button className={`${styles.button} ${styles.buttonSecondary}`} type="button" onClick={() => void start(deviceId || undefined)}><ScanIcon />{state === "paused" ? "Encender la cámara" : "Volver a intentar"}</button>}
      <button className={`${styles.button} ${state === "error" ? styles.buttonPrimary : styles.buttonSecondary}`} type="button" onClick={() => { release(); onManual(); }}><KeyboardIcon />Escribir el código</button>
      <button className={`${styles.button} ${styles.buttonQuiet}`} type="button" onClick={() => { release(); onCancel(); }}>Cancelar</button>
      {scanning && devices.length > 1 && <label className={styles.cameraSelect}><span><SwitchCameraIcon width={18} height={18} />Cambiar de cámara</span><select className={styles.select} value={deviceId} onChange={(event) => { void start(event.target.value || undefined); }}><option value="">Cámara predeterminada</option>{devices.map((item, index) => <option key={item.deviceId} value={item.deviceId}>{item.label || `Cámara ${index + 1}`}</option>)}</select></label>}
    </div>
    <p className={styles.fine}>Leer el QR solo consulta el cupón. La entrega se registra recién cuando la confirmás.</p>
  </section>;
}
