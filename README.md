# ScreenBridge

ScreenBridge is a modern, web-based remote screen-sharing and control visualizer. It features an **auto-discovery** networking layer that allows you to instantly find and securely pair with devices on your network without manually typing IPs, URLs, or port numbers.

## How to use as a Host

1. Open the application on your computer.
2. Select **Host this PC** from the bottom of the discovery list.
3. Configure your framerate and resolution scale.
4. Click **Start Sharing** and select the screen to broadcast.
5. Your PC is now active and broadcasting its presence to the network. Viewers will see your PC name in their discovery list.
6. Look at the **Pairing Code** (a 4-digit PIN) shown on your Host Dashboard. You will need this when someone tries to connect to you.

## How to use as a Viewer (Tablet / Phone)

1. Open the application on your tablet or smartphone.
2. The app will automatically scan for active hosts on the network.
3. Tap on the PC you wish to connect to.
4. Enter the **4-digit PIN** displayed on the host's screen.
5. Your device is now securely paired! In the future, tapping on this PC will connect you instantly without requiring the PIN again.
6. The host's screen will begin streaming seamlessly.

### Remote Controls

- **Mouse:** 
  - Single tap to left-click. 
  - Long press or tap two fingers to right-click. 
  - Tap and drag to move and drop.
- **Keyboard:**
  - Tap the **Keyboard icon** at the top right of the viewer screen. 
  - Your tablet's native virtual keyboard will slide up. Keystrokes are transmitted in real-time.
- **Audio:** 
  - Host system audio can be captured (if your browser supports loopback capture) and toggled via the speaker icon.

---

### A Note on Desktop Automation Sandboxing

Because browsers enforce strict sandboxed security boundaries, a web page cannot natively take over your operating system's hardware mouse or keyboard. 

When you use the viewer to click, drag, or type, the events are successfully streamed back to the Host Dashboard in real-time. The dashboard will **visualize** these inputs (by showing a red/blue dot where the mouse is pointing, and displaying a log of keystrokes). 

To turn this into a **true** remote desktop application where the mouse physically moves around your Windows OS:
1. Run the Express backend of this app natively on your host OS as a Node process.
2. Install an automation package such as `robotjs` or `@nut-tree/nut-js`.
3. Intercept the incoming WebSocket `input_event` coordinates and pipe them directly into the native robot package commands.
