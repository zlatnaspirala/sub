# sub-client

Outbound WebSocket remote desktop, system audio, hardware/webcam access, process monitor, scheduler, and OS control host client for **sub**.

If you use default input parameters you can take remote control on your machine from 
https://sub-co54.onrender.com .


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

## Screenshots

### Desktop Viewer & Host Control

| Welcome / Overview | Remote Control Studio |
| :---: | :---: |
| ![Welcome Page](./screenshots/sub-welcome-page.png) | ![Remote Control](./screenshots/sub-remote-control.png) |

| Admin Task & Process Monitor | Funny & Pranks Modules |
| :---: | :---: |
| ![Admin Task Monitor](./screenshots/sub-remote-control-admin.png) | ![Funny and Pranks](./screenshots/sub-remote-control-funny-pranks.png) |

| Host Node Code | Relay Architecture Pipeline |
| :---: | :---: |
| ![Host Node Code](./screenshots/sub-remote-control-get-host-node-code.png) | ![Pipeline](./screenshots/sub-remote-control-pipeline.png) |

### Mobile Browser UI

| Mobile View 1 | Mobile View 2 | Mobile View 3 |
| :---: | :---: | :---: |
| ![Mobile View 1](./screenshots/Screenshot_2026-11-16-00-53-59-836_com.android.chrome.jpg) | ![Mobile View 2](./screenshots/Screenshot_2026-11-16-00-54-44-423_com.android.chrome.jpg) | ![Mobile View 3](./screenshots/Screenshot_2026-11-16-00-55-00-547_com.android.chrome.jpg) |

| Mobile View 4 | Mobile View 5 | Mobile View 6 | Mobile View 7 |
| :---: | :---: | :---: | :---: |
| ![Mobile View 4](./screenshots/Screenshot_2026-11-16-00-55-38-106_com.android.chrome.jpg) | ![Mobile View 5](./screenshots/Screenshot_2026-11-16-00-55-48-261_com.android.chrome.jpg) | ![Mobile View 6](./screenshots/Screenshot_2026-11-16-00-55-56-749_com.android.chrome.jpg) | ![Mobile View 7](./screenshots/Screenshot_2026-11-16-00-56-09-051_com.android.chrome.jpg) |

## Publishing to npm

```bash
cd test
npm login
npm publish --access public
```
