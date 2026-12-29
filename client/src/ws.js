import { useEffect, useRef } from 'react';
import { getToken } from './api';

export function useSocket(onMessage) {
  const cbRef = useRef(onMessage);
  cbRef.current = onMessage;

  useEffect(() => {
    let ws;
    let closed = false;
    let retryTimer;

    const connect = () => {
      const token = getToken();
      if (!token || closed) return;
      const proto = window.location.protocol === 'https:' ? 'wss' : 'ws';
      ws = new WebSocket(`${proto}://${window.location.host}/ws?token=${encodeURIComponent(token)}`);
      ws.onmessage = (ev) => {
        try {
          cbRef.current?.(JSON.parse(ev.data));
        } catch {

        }
      };
      ws.onclose = () => {
        if (!closed) retryTimer = setTimeout(connect, 2000);
      };
      ws.onerror = () => {
        try { ws.close(); } catch {  }
      };
    };
    connect();

    return () => {
      closed = true;
      clearTimeout(retryTimer);
      try { ws?.close(); } catch {  }
    };
  }, []);
}
