# CardioCam

*[Leia em português](README.md)*

**[Open it in the browser](https://cardiocam.vercel.app)**: works on computers and phones, with nothing to install. The video never leaves the device.

Measures heart rate from video, without touching the person. The camera picks up skin color variations caused by blood flow, and the
system turns them into a number.

The technique is called remote photoplethysmography (rPPG). The principle is the same as a finger oximeter, with one difference: instead of
an LED and a photodiode against the body, we use ambient light and an ordinary webcam.

Project for the Image and Signal Processing class. It was chosen precisely because it needs both halves: detecting and cropping the face is
image processing; extracting a 1 Hz oscillation buried in noise is signal processing.

The [optional experiments](docs/experimentos.md) add SSR, independent regions, stabilization, comparison of estimators and consensus, exposure,
photometry, compression, neural networks, per-participant recalibration and eye/movement modalities. The command `cardiocam teleconsulta camera`
implements a prototype of local measurement with transmission of readings. These features have software tests and remain experimental; the
[audit](docs/validacao-e-plano.md) separates implementation from real validation.

The documents in `docs/` are in Portuguese.

## How it works

For each frame, the system follows the path below. The first three stages are image, the others are signals, and the RGB mean is the border between
the two worlds.

```
video frame
  └─ face detection (Haar cascade / Viola-Jones)
      └─ box stabilization (exponential mean + jump rejection)
          └─ regions of interest (forehead and cheeks)
              └─ skin chosen by the person's own color
                  └─ spatial mean of the pixels  ← 3 numbers per frame
                      └─ 10 s sliding window
                          └─ resampling on a uniform time grid
                              └─ rPPG algorithm (GREEN / CHROM / POS / ICA)
                                  └─ detrending (Tarvainen)
                                      └─ Butterworth band-pass 0.7–4 Hz
                                          └─ FFT + parabolic peak refinement
                                              └─ beats per minute
```

Some points that decide whether it works or not:

**Why the spatial mean is indispensable.** The intensity variation caused by the pulse is very small, below the read noise of a single pixel. In this
project's simulations the realistic value adopted is 0.3%. Since that noise is roughly independent between pixels, averaging N of them reduces the
deviation by a factor of √N. That is what makes the signal emerge.

**Why stabilize the face box.** The cascade detects the face from scratch on every frame, and the box wobbles by a few pixels even when the person is
still. Since we measure the mean inside that box, the shaking makes the region include more skin at one moment and more hair at another. This injects a
variation much larger than the pulse, in the same frequency band.

**Why four algorithms.** They are not interchangeable, and the difference between them is the most interesting content of the project (see the table below).

**Why the background of the frame is measured too.** The wall behind the person has no pulse: everything that oscillates in it is ambient light or the camera
gain adjusting itself. This makes the background a direct measurement of the disturbance, and whatever it can explain is removed from the face signal.

This step closes a gap that the chromatic methods leave. CHROM and POS assume that the distortion is proportional across the three channels, which holds for a
change in brightness but not for automatic white balance, which adjusts each channel separately. In a scenario with white balance oscillating inside the heart
rate band and a random gain in each channel, POS got 178 of 400 simulated cases right without the correction and all 400 with it
(`tests/integracao/test_fundo_balanco_de_branco.py`). In practice the difference should be smaller: the wall does not receive exactly the same light.

The ideal would simply be to turn off automatic exposure and white balance, and the system tries to do that when it opens the camera. Many webcams do not expose
those controls: the one used in development refuses every attempt on both Windows backends. The background correction works regardless.

**Why the number takes a while to appear.** Live, a rhythm only becomes a number if it repeats between windows. In sessions made only of the noise of a real
webcam, the old rule showed some number in 97% of them; the current one, in 1%. With a pulse present, the first number comes out between 15 and 40 seconds. The
measurements and the limits are in [ADR 0007](docs/adr/0007-consenso-no-tempo-para-publicar.md).

## Desktop app

A square on the screen, with an on/off button, and an overlay in a corner showing the reading on top of everything, in the style of game panels. It stays in the
tray and keeps measuring with the window closed.

```bash
python -m cardiocam.desktop
```

It measures from two sources: the computer's camera, or **the window of a meeting** (Teams, Meet, Zoom, WhatsApp), chosen from a list of open windows. Reading the
window solves a problem that has no other way out: none of these platforms hands the participants' video to an outside program.

## Browser page

The [`web/`](web/LEIAME.md) folder has the same measurement in plain JavaScript, published at [cardiocam.vercel.app](https://cardiocam.vercel.app). It measures from the
face, from a finger on the phone's camera, from a recorded video or from a call window. It had left the repository on 2026-10-07 and came back on 2026-12-27, with three
defects fixed:

| Defect | Effect |
| --- | --- |
| Opening the camera turned face tracking off | the detector never ran live |
| Frames at uneven intervals treated as even | a 75 bpm video was read as 79 |
| Skin chosen by a fixed color range | dark tones, and light ones under cold light, were not measured ([ADR 0008](docs/adr/0008-pele-pela-cor-da-propria-pessoa.md)) |

To measure **during** a meeting, use the desktop app: the browser freezes the tab in the background and makes you choose the window again in every session. On phones, no
browser allows reading another app's screen.

## Measuring in a call

The caveat for meetings, which is also stated on screen: the video that arrives has already been compressed with chroma subsampling, and the codec's rate control discards
precisely the subtle variation in homogeneous regions, which is the exact description of the pulse. It can be measured, with a much lower signal-to-noise ratio, and it
needs good light and a person who stays still.

**The face is detected by a Haar cascade.** The three measured regions follow the face box, and the person can move. There is no outline to fit into and no line to align with.

The path here went through two attempts, and both taught something.

The first located the face by the **skin blob**, reusing the chrominance classifier the project had already tested. It passed every synthetic scenario and failed on the first
real photo, for the simplest possible reason: **the beige wall of the room falls in the skin chrominance range and is larger than the face**. The resulting box covered 99% of the
width of the frame. No threshold adjustment fixes that, because the problem is not the threshold: it is the assumption that the largest skin-colored blob is a face.

The second would have been BlazeFace through MediaPipe, measured and discarded for three reasons: a 9.3 MB WebAssembly runtime and a package above 18 MB, not viable on a page that
opens on phones; the site's security policy would have to be loosened in two directives to download from a third party; and a WebAssembly model does not run in the Node test suite.

The cascade solves all three: **107 KB of converted model**, plain JavaScript, hosted on the site itself, and it is the same algorithm as the Python version, which puts both
implementations at parity. On the same photo where color failed, it finds the face four pixels away from where OpenCV finds it.

There were two mistakes in the port, both worth recording because the symptom did not point to the cause. One was assuming that the weak classifiers were decision stumps, when they are
trees: the detector passed two stages and died on the third, at every position and every scale. The other was the window normalization, which in OpenCV uses the window shrunk by one pixel
and the square root of (area × sum of squares − sum²), not the standard deviation: mixing the conventions gives a scale error of hundreds of times.

**Two things that measuring movement taught**, and that go against intuition:

- **Slow movement does not ruin the measurement.** A displacement at 0.15 Hz is far below the heart rate band, and the band-pass removes it before any estimate. With the region frozen and
  the face swinging by 10% of the frame, the error stayed at 0.0 bpm. What tracking buys is tolerance to **large** displacement, in which the frozen region leaves the face and there is no
  skin left to measure.
- **A synthetic face of uniform color hides the problem completely.** With the face painted in a single color, the skin mask selects only skin pixels inside the region, and all of them carry
  the same pulse, so the measurement comes out perfect even with the region in the wrong place. The scenario only starts to mean something with a shading gradient along the face, which is what
  exists in reality.

Both conclusions came from a control test that failed two versions of the scenario. Both times the right thing was to change the scenario, not the threshold.

**The number displayed uses exponential smoothing of the estimates.** Each window produces its own spectral estimate. The current Python pipeline does not keep an average of the spectra of
successive windows. The smoothing comparisons documented in earlier versions need to be reproduced on this pipeline.

**The background correction is configurable.** When `usar_fundo=True`, the pipeline applies the rectification before extracting the pulse. It does not compute two versions to pick the one with the
highest SNR automatically. The reference must represent lighting shared with the face; clothes, people passing by and movement can contaminate it. This assumption needs to be evaluated against a
cardiac reference.

**The capture rate is limited to 20 frames per second, on purpose.** The camera cannot expose a frame for longer than the interval between frames: at 60 the limit is 16 ms, at 20 it is 50 ms. Odinaev et
al. (CVPRW 2023) found the exposure optimum at 1/16 of a second and show that longer exposure improves the correlation with the contact photoplethysmograph in low light, working down to 25 lux in the
configuration studied. The 20 FPS target is a practical choice, not a universal limit demonstrated by a systematic review. An [online webcam study](https://doi.org/10.3758/s13428-024-02398-0) adopted 20 FPS
as a selection rule. Whether it is enough also depends on the band, exposure, noise and time regularity: the API default goes up to 4 Hz and the command line default up to 200 bpm. The analysis uses the
timestamps delivered.

## Installation

```bash
git clone https://github.com/fabriciojunio/cardiocam.git
cd cardiocam
python -m venv .venv
.venv\Scripts\activate        # Windows
source .venv/bin/activate     # Linux and macOS
pip install -e ".[dev]"
```

It needs Python 3.10 to 3.13. OpenCV is limited to the 4.x line, the one used in the tests. The cascade classifiers come with that package and avoid a download at runtime. A new major version needs a
compatibility check before the dependency range is widened.

## Usage

The usual way is the app:

```bash
python -m cardiocam.desktop     # or cardiocam-app, after installing
```

A square with one button. The footer shows where it is measuring from and opens the list of open windows when clicked. The reading appears in an overlay in the corner of the screen, which takes no clicks and
does not get in the way of the meeting underneath. Closing the window sends the program to the tray, where it keeps measuring.

Opening the camera takes a few seconds, and the screen says so while it happens: measured on this machine, 7.7 s, which is the cost of Media Foundation enumeration. After that, the app reaches 28 frames per
second.

**The quality model decides too.** For each window, the eleven features are extracted from the same frames that produced the estimate, the Bayesian model returns the probability that the error is within 3 bpm,
and below the threshold chosen during calibration the number is refused instead of displayed. The overlay shows the probability next to the signal-to-noise ratio, because they are two different things: SNR is
the first sieve, and the model catches the case that gets through it, a window that looks good and has a wrong estimate.

The model that ships with the program was trained on 349 windows from the synthetic battery, and carries its own provenance inside the file: 8.16 bpm when always answering against 5.39 bpm at 49.2% coverage.
Retraining and saving is one command:

```bash
cardiocam qualidade --gravar-modelo
```

The caveat is in [Knowing when not to measure](#knowing-when-not-to-measure) and is worth repeating here: the measured failure mode is the artifact never seen before, and measuring through the window of a
compressed meeting is exactly that case. The verdict is an indication, not a guarantee, which is why the probability appears on screen instead of being hidden behind a badge.

The command line still exists, and it is how everything else is done:

```bash
cardiocam ao-vivo
```

The window shows the face with the measured regions marked, the recovered pulse wave, the spectrum with its peak highlighted and the value in bpm. During the first 10 seconds a progress bar appears: it is the
analysis window filling up. Keys: `q` quits, `r` restarts, `1` to `4` switch algorithms live.

Analyzing a recorded video:

```bash
cardiocam arquivo gravacao.mp4 --mostrar
```

Measuring a region of the screen, for example the window of a video call:

```bash
cardiocam tela --x 100 --y 200 --largura 640 --altura 480
```

Running with no camera at all, with a simulated pulse of known frequency (useful to demonstrate the system and to check the error):

```bash
cardiocam simular --bpm 84 --duracao 20
```

Comparing the algorithms and generating the metrics table:

```bash
cardiocam avaliar --saida docs/metricas.md
```

Training the abstention model and measuring error against coverage:

```bash
cardiocam qualidade --saida docs/abstencao.md
```

## The four algorithms

All of them receive the same RGB series and the same post-processing. The only difference measured is how they combine the color channels.

| Method | Idea | Reference |
| --- | --- | --- |
| GREEN | Uses only the green channel, where hemoglobin absorbs the most | Verkruysse et al., 2008 |
| CHROM | Two chromatic projections combined to cancel specular reflection | de Haan and Jeanne, 2013 |
| POS | Projection onto a plane orthogonal to the skin tone direction | Wang et al., 2017 |
| ICA | Blind source separation on the three channels | Poh et al., 2010 |

Result over 56 synthetic scenarios with known frequency, from 48 to 180 bpm (`cardiocam avaliar`):

| Algorithm | Mean error (bpm) | RMSE (bpm) | Within ±3 bpm |
| --- | ---: | ---: | ---: |
| GREEN | 12.01 | 22.45 | 71% |
| CHROM | 0.02 | 0.05 | 100% |
| POS | 0.02 | 0.03 | 100% |
| ICA | 12.01 | 22.45 | 71% |

Mean error by scenario:

| Scenario | GREEN | CHROM | POS | ICA |
| --- | ---: | ---: | ---: | ---: |
| ideal | 0.02 | 0.00 | 0.00 | 0.01 |
| weak pulse | 0.35 | 0.03 | 0.02 | 0.02 |
| high noise | 0.22 | 0.10 | 0.06 | 0.04 |
| lighting drift | 0.03 | 0.01 | 0.01 | 0.01 |
| in-band interference | 42.01 | 0.01 | 0.01 | 42.00 |
| strong interference | 42.00 | 0.01 | 0.01 | 42.00 |
| irregular capture | 0.03 | 0.02 | 0.02 | 0.01 |

The row that matters is the in-band interference. They all tie when the disturbance is a slow lighting ramp, because the detrending and the band-pass already eliminate it before any algorithm acts. What separates the
methods is a light oscillation that falls *inside* the 0.7 to 4 Hz range, where filtering does not help.

In that case GREEN is off by 42 bpm, exactly the distance between the pulse and the interference. It locks on to the disturbance, because looking only at the brightness of the green channel there is no way to tell "more
blood arrived" from "more light arrived". CHROM and POS can tell, because blood changes the *color* (it absorbs much more in green than in red) while lighting changes the three channels in the same proportion.

ICA fails by the same amount, for a different reason that is known in the literature: it separates the sources correctly, but has to choose which component is the pulse, and it picks the one with the cleanest spectrum. A
strong sinusoidal interference is cleaner than a real pulse. This is the intrinsic ambiguity of blind separation.

That is why the system's default is POS.

## Knowing when not to measure

This is the second half of the system, and it has the authority to silence the answer.

The first half estimates the frequency. The problem is that it **always** returns a number: when the window is bad, the wrong number looks exactly like the right one, and the reader has no way to tell them apart.

```bash
cardiocam qualidade --saida docs/abstencao.md
```

The command runs the whole battery through the real pipeline, extracts the features of each window, fits the model and prints the curve.

### What the model is

A **Bayesian logistic regression**, fitted by Laplace approximation, in numpy, with no new dependency. It estimates the chance of the window being within tolerance, and the system refuses below a threshold.

It is Bayesian for a reason that decides the project. An ordinary classifier returns a number and does not separate two very different cases: "I have seen many windows like this and 70% were right" and "I have never seen anything
like this, my guess is 70%". In a system that will **refuse to measure** based on that number, confusing the two makes the refusal arbitrary exactly where the model has no experience.

### The result, and it has two sides

The measurement that matters is not "how much the error drops". It is **how much it drops depending on what is asked of the model**, and here the answer depends on what the test treats as new:

| Partition | Always answering | Best with abstention |
| --- | ---: | ---: |
| By **frequency** (known artifact, new bpm) | 8.16 bpm | **0.01 bpm** at 40.7% |
| By **condition** (artifact never seen) | 10.52 bpm | 8.01 bpm at 16.4% |

Positive side: when the type of artifact is represented in training, the model separates good windows from bad ones almost perfectly. At the operating point adopted, the error drops from 8.16 to 5.39 bpm by refusing half of the windows.

Negative side, and the one worth knowing: **the model does not generalize to an artifact it has never seen**. Keeping reasonable coverage, the gain disappears.

The practical conclusion is direct and not comfortable: a quality model needs to be trained on the artifacts that will occur, and its failure mode is the new artifact. Claiming the opposite would require evidence this measurement does not
provide.

### Why the new artifact gets through

Because the worst of them produces an **excellent** spectrum.

The robustness battery separates two movement regimes, and both were measured:

- **broadband movement** spreads energy, lowers the signal-to-noise ratio, and the system **refuses** through the gate that already existed. This is the benign failure;
- **rhythmic movement**, narrow-band and inside the heart rate range, creates a clean competing peak. The method locks on to it and confidently answers a number that is off by thirty beats. High signal-to-noise ratio, prominent peak,
  frequency stable between subwindows: every feature says "good window".

### The feature that weighs the most

| Feature | Weight | Deviation |
| --- | ---: | ---: |
| `razao_harmonica` (harmonic ratio) | +4.56 | 0.88 |
| `jitter_temporal` (time jitter) | +0.93 | 0.74 |
| `snr_db` | +0.93 | 0.38 |
| `proeminencia` (prominence) | −0.94 | 0.32 |
| `correlacao_com_fundo` (correlation with the background) | −0.48 | 0.19 |

The harmonic ratio dominates, and physics explains it: the pulse rises fast and falls slowly, so it deposits energy at 2f; a lighting oscillation is sinusoidal and does not. This is exactly the idea the class report had listed as future work to
fix ICA's selection criterion, now measured.

Four features end up with zero weight and the deviation of the prior, because they do not vary on the analytic path, which has no image: skin fraction, saturated fraction, region displacement and saturation. That is the right answer, "I did not
observe it", instead of a number that would be read as information.

### The limit of the calibration

The ECE stays at 0.26 after temperature correction, fitted out of sample. The remaining miscalibration is in the middle ranges, where the calibration partition has few windows. It is in the report's reliability diagram, with the count for each
range, and it should not be hidden: a threshold chosen over a miscalibrated probability means less than it promises.

The full reasoning, with the alternatives that were discarded, is in [ADR 5](docs/adr/0005-abstencao-com-incerteza-calibrada.md).

## Tests

```bash
pytest -n 4                    # full suite
pytest -m "not lento"          # skips the video tests
pytest --cov=cardiocam         # with coverage
```

The signal tests use known frequencies, and the video tests go through the pipeline with rendered faces. There are also controlled substitutes for the camera, capture and Windows APIs and for quality failures, to reproduce conditions that do not
depend on the hardware available. This does not measure accuracy on patients.

- **Unit:** filters, spectrum, skin, geometry, time, persistence and quality.
- **Integration:** algorithms, export, refusals, CLI, Qt and synthetic training.
- **End to end:** rendered video, Haar detector and final estimate.

Use `pytest --collect-only -q` to get the count for the installed version. The audit results and the pending items are in the [validation plan](docs/validacao-e-plano.md).

Three tests exist to prove that the system knows how to say "I don't know", the most important requirement of a meter: a filmed plain wall, an image saturated at 255 and a video shorter than the window must not produce any value.

The coverage target is 80%, with branches. The configuration excludes the boundaries `fontes/webcam.py`, `fontes/tela.py` and `ui/app.py`; the exclusions do not mean that those modules were validated on hardware. The percentage must come from the run
corresponding to the version, without reusing numbers from old revisions.

## Experiments and cardiac reference

LGI, OMIT and adaptive PBV are available for experimental comparison:

```bash
python -m cardiocam.avaliacao.experimentos
python -m cardiocam.avaliacao.referencia docs/exemplos/manifesto-sintetico.json --saida resultado.json
```

The second command uses a synthetic numeric example. To evaluate real videos, use the [reference protocol](docs/protocolo-validacao-real.md). The distributed quality model was trained on synthetic data and still needs calibration and evaluation on unseen
participants. The app is a research prototype; it has not been validated for clinical decisions.

## Privacy

The measurement of a physiological signal is sensitive personal data under the LGPD, Brazil's data protection law. The project was built with that in mind:

- All processing is local. Nothing is sent anywhere, and the system makes no network request.
- No video frame is written to disk at any moment. The `--salvar` option only saves the numeric series (time, bpm, signal-to-noise ratio).
- Measuring another person requires their consent. This applies especially to the screen capture mode, which can measure someone in a video call.

## Limitations

It is worth being direct about what the system does not do:

- **It is not a medical device.** It is not for diagnosis, and the heart rate variability computed here is indicative, not clinical.
- **It does not work from a photo.** This is a physical impossibility, not an implementation limit: frequency is a measurement over time, and a single image has no time axis. At least about 10 seconds are needed.
- It needs a front-facing face and enough light. Against the light, the signal disappears.
- **Movement is tolerated, unstable lighting is not.** Tracking solves measuring the right place while the person moves, and the tests require it with the face crossing 25% of the frame. What it does not solve is the other mechanism: turning the head changes
  the angle between the skin and the light, and that changes the reflected color for a reason that is not the pulse. Stable light is still worth more than staying still.
- **The number from the synthetic scenario is optimistic by one or two orders of magnitude.** An error of 0.02 bpm is the signature of an easy scenario, not of good performance: the literature reports 3.67 bpm for POS on real data (rPPG-Toolbox, 2023). Any result
  of ours below 1 bpm on real data should be treated as a suspected protocol error.
- Compressed video degrades the result a lot. Video call codecs use chrominance subsampling and discard precisely the subtle variations in homogeneous regions, which is the exact description of what we are looking for. That is why the call source evaluates
  resolution, frame rate and face size at capture time, and warns before measuring.

## Structure

```
src/cardiocam/
  dominio/      entities, Result type and errors; does not depend on OpenCV or I/O
  sinais/       filters, detrending, spectrum, peaks, sliding window
  visao/        face detection, tracking, regions, skin mask
  rppg/         the four algorithms, behind a common interface
  fontes/       webcam, file, screen and simulator
  pipeline/     orchestration and measurement state
  qualidade/    the model that decides whether the window is good, and abstention
  ui/           panel overlaid on the video
  desktop/      the window, the overlay and the measurement loop
  avaliacao/    comparative benchmark
```

Dependencies always point inward: `dominio` imports nothing from the project, and `pipeline` knows the layers below only through interfaces. This is what makes it possible to replace the webcam with a simulator in the tests without touching a single line of the logic.

## Documentation

- [Technical report](docs/RELATORIO.md): theoretical background, methodology and discussion of the results
- [Architecture decisions](docs/adr/): the reasons behind the choices that are not obvious
- [ADR 6](docs/adr/0006-exposicao-contra-taxa-de-quadros.md): the dispute between exposure and frame rate, and how three corrections in a row missed the target because they were made without measuring the camera

## License

MIT.
