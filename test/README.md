# sub-client

Outbound WebSocket remote desktop, system audio, hardware/webcam access, process monitor, scheduler, and OS control host client for **sub**.

## Install

```bash
npm install sub-client
```

## Quick Usage

```js
import { Sub } from 'sub-client';

const WS_URL = 'wss://sub-co54.onrender.com/ws';
const SESSION_ID = 'desk-main';
const PIN = '';
const TARGET_FPS = 24;

const subHost = new Sub(WS_URL, SESSION_ID, PIN, TARGET_FPS);
```

Calling `new Sub()` with no arguments uses those exact defaults:

```js
import { Sub } from 'sub-client';

const subHost = new Sub();
```

You can also pass an options object or disconnect cleanly:

```js
const subHost = new Sub({
  wsUrl: 'wss://sub-co54.onrender.com/ws',
  sessionId: 'desk-main',
  pin: '',
  targetFps: 24,
});

// Stop host streaming cleanly
subHost.disconnect();
```

## Publishing to npm

```bash
cd test
npm login
npm publish --access public
```
