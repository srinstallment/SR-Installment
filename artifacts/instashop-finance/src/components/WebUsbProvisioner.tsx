import { useState } from 'react';
import { Adb, AdbDaemonTransport } from '@yume-chan/adb';
import AdbWebCredentialStore from '@yume-chan/adb-credential-web';
import { AdbDaemonWebUsbDeviceManager } from '@yume-chan/adb-daemon-webusb';
import { Smartphone, Loader2 } from 'lucide-react';

export function WebUsbProvisioner() {
  const [log, setLog] = useState<string>('');
  const [busy, setBusy] = useState(false);

  const runShell = async (adb: Adb, cmd: string): Promise<string> => {
    const socket = await adb.createSocket(`shell:${cmd}`);
    const reader = socket.readable.getReader();
    const decoder = new TextDecoder();
    let output = '';
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) output += decoder.decode(value, { stream: true });
    }
    output += decoder.decode();
    return output.trim();
  };

  const runUsbSetup = async () => {
    const manager = AdbDaemonWebUsbDeviceManager.BROWSER;
    if (!manager) {
      setLog('Error: Use Google Chrome or Microsoft Edge on a PC.');
      return;
    }

    try {
      setBusy(true);
      setLog('1. Select your phone in the browser popup...');
      const device = await manager.requestDevice();
      if (!device) {
        setLog('Cancelled: No phone selected.');
        return;
      }

      setLog('2. Connecting... Tap "Allow USB debugging" on the phone screen.');
      const connection = await device.connect();
      const credentialStore = new AdbWebCredentialStore('SR-Installment');
      const transport = await AdbDaemonTransport.authenticate({
        serial: device.serial,
        connection,
        credentialStore,
      });
      const adb = new Adb(transport);

      setLog('3. Downloading LockGuardAgent.apk from server...');
      const apkRes = await fetch('/LockGuardAgent.apk');
      if (!apkRes.ok) {
        throw new Error(`APK download failed (${apkRes.status})`);
      }
      const apkBytes = new Uint8Array(await apkRes.arrayBuffer());

      setLog('4. Pushing APK to phone over USB...');
      const sync = await adb.sync();
      await sync.write({
        filename: '/data/local/tmp/LockGuardAgent.apk',
        file: new ReadableStream({
          start(controller) {
            controller.enqueue(apkBytes);
            controller.close();
          },
        }),
      });
      await sync.dispose();

      setLog('5. Installing app & activating Device Owner...');
      const installOut = await runShell(
        adb,
        'pm install -r /data/local/tmp/LockGuardAgent.apk'
      );
      if (!installOut.includes('Success')) {
        setLog(`Install failed: ${installOut || 'Enable Install via USB in Developer options on phone'}`);
        await adb.close();
        return;
      }

      const dpmOut = await runShell(
        adb,
        'dpm set-device-owner app.instashops.deviceguard/.MyDeviceAdminReceiver'
      );

      if (dpmOut.includes('Success')) {
        await runShell(
          adb,
          'am start -n app.instashops.deviceguard/.MainActivity'
        );
        setLog('Success! Lock Guard activated and opened on phone.');
      } else {
        setLog(`Device Owner failed: ${dpmOut || 'No output returned'}`);
      }

      await adb.close();
    } catch (err: any) {
      setLog(`USB Error: ${err?.message || String(err)}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="p-3 border rounded-lg bg-slate-50 space-y-2">
      <button
        type="button"
        onClick={runUsbSetup}
        disabled={busy}
        className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-emerald-600 rounded-md hover:bg-emerald-700 disabled:opacity-50"
      >
        {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Smartphone className="w-4 h-4" />}
        {busy ? 'Setting up phone...' : 'Connect & Enroll via USB (Chrome)'}
      </button>
      {log && <p className="text-xs font-mono text-slate-700">{log}</p>}
    </div>
  );
}
