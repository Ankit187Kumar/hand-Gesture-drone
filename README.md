# Hand gesture drone

A full-screen 3D drone controlled by hand movements through the webcam. Works from about 2 to 5 metres.

| Movement (hands at chest level) | Drone |
|---|---|
| Two hands apart | Opens into its parts |
| Two hands together | Closes |
| One hand left, right, up, down | Closes and turns or tilts |
| Hands down | Keeps flying |

## Files

- `index.html`, `app.js`: page, 3D scene and camera
- `gestures.js`: gesture rules; sensitivity settings are in `TUNING` at the top
- `finder.js`: finds a person and zooms in on them
- `skin.js`: checks that a hand is really visible
- `pose/`: MediaPipe Pose body tracking (Apache-2.0)
- `drone.glb` and the `.jpg` files: drone model and its textures

The camera starts by itself when the page opens; the browser asks for permission the first time. Click the page once for full screen; the same click retries the camera if it was refused.

The camera preview is hidden. Press C to show or hide it, for example to check hand positions.

## Run and deploy

There is no build step. Run `python3 -m http.server` in this folder and open http://localhost:8000.
On Vercel, import the repository with the "Other" preset and no build command. The camera needs HTTPS, which Vercel provides.
