# Hand gesture drone

A full-screen 3D drone controlled by hand movements through the webcam. Works from about 2 to 5 metres.

| Movement (hands at chest level) | Drone |
|---|---|
| Two hands apart | Opens into its parts |
| Two hands together | Closes |
| One hand left, right, up, down | Closes and turns or tilts |
| Two hands apart, held still for a second | Locks open; then point with one hand to see part names |
| Hands down | Closes and keeps flying; after 5 seconds it returns to the start position, and after 10 it performs by itself |

It follows whoever raises a hand and ignores people standing with their hands down. That person keeps control, and everyone else is ignored, until their hands have been down for 5 seconds (`OWN_MS` in `finder.js`) or they leave the picture.

Keys: C shows the camera preview, M turns sound on or off, Esc stops the camera. Sound starts after the first click.

## Files

- `index.html`, `app.js`: page, 3D scene and camera
- `gestures.js`: gesture rules; sensitivity settings are in `TUNING` at the top
- `finder.js`: finds the person with a raised hand and zooms in on them
- `parts.js`: part names and highlighting; edit `NAMES` to change the wording
- `show.js`: the automatic show and the moving hand pictures
- `sound.js`: propeller hum and clicks
- `skin.js`: checks that a hand is really visible
- `pose/`: MediaPipe Pose body tracking (Apache-2.0). On a slow computer the page switches to the lighter model, a lower resolution and 30 pictures a second by itself; the speed is shown under the camera preview
- `hands/`: MediaPipe Hands (Apache-2.0), used in its own frame to confirm hands that are hard to see
- `drone.glb` and the `.jpg` files: drone model and its textures

The camera starts by itself when the page opens; the browser asks for permission the first time. Double tap the page for full screen and again for normal; one tap retries the camera if it was refused.

The camera preview is on for testing. Click the bottom right corner (an invisible button) or press C to hide or show it; the choice is remembered on that computer. To hide it from the start, add `class="clean"` to `<body>` in `index.html`.

## Run and deploy

There is no build step. Run `python3 -m http.server` in this folder and open http://localhost:8000.
On Vercel, import the repository with the "Other" preset and no build command. The camera needs HTTPS, which Vercel provides.
