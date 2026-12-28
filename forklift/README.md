# Predicting a forklift pickup

In the live lab, Pip needs a computer and empty hands to order a box. The blue warehouse shows the forecast and the yellow warehouse carries out the order. An approach can line up, stop short or hit the shelf. A collision keeps the hatch locked and costs 30 seconds. The controller takes fresh images and tries smaller movements. Only parking after a successful delivery releases a box.

The replay at /forklift compares three saved setups. Choose a shelf, then try the recommended move, coasting or an alternative on the same start. The examples deliberately include a success, an impact and a short stop. The server calculates the forecasts and physics once and caches them. The replay never contacts an LLM, consumes supplies or adds a score.

## What the model learns

Two synthetic 144 by 96 infrared images, 150 ms apart, show a pair of reflectors. A detector measures their center and separation. A shared encoder projects those three measurements into four features. Given the two embeddings and controls for shift, drive and lift, a small network predicts the change in the embedding half a second ahead. The training loss compares the predicted and observed future embeddings. Variance and covariance terms discourage collapse. Only after that training finishes does a separate regression convert the frozen embeddings to centimeters.

The server ranks 125 controls by predicted final offset. Pip sees three settings and their predicted X, Y and Z offsets. If the response omits a setting, the controller uses the top one. A retry uses the top setting at reduced gain. The physics simulation alone measures the resulting offset. A gap above 4 cm stops short. Overshooting by more than 5 cm or missing sideways or vertically by over 4 cm at the shelf causes an impact.

The learned task is final alignment. Driving between stations, placing a box and parking use programmed routes. The model never receives the warehouse map, true position or hidden actuator response. It has no RGB scene understanding. It cannot train itself during a run. Retrying with smaller movements is feedback control.

## Reproduce on a CPU

Run from the repository root with Node 24 and uv installed. Training replaces the local model and parity fixture. The deployed container has no Python dependency.

```sh
uv run --python 3.12 --with torch==2.8.0 --with numpy==2.2.6 python forklift/train.py
node forklift/evaluate.mjs
```

Training uses 24,000 generated transitions. With the checked-in weights, the top forecast aligned on 821 of 1,000 separate simulated approaches, compared with 836 for a calibrated controller that uses the same camera and the true equations at nominal load. Swapping camera pairs reduced alignment to 97. These are paired simulator measurements with the controller choosing its best candidate. Live LLM choices can differ. They imply no advantage over calibrated physics or performance on a real vehicle.
