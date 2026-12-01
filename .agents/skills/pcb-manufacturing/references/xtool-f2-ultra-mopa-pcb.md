# PCB Engraving with xTool F2 Ultra

Source: https://wiki.aalto.fi/spaces/AF/pages/426481713

## Before you Start

This process expects that you are familiar with PCB milling process using either Roland SRM-20 or Bungard CCD/2 milling machines.

## Workflow Overview

The primary use of the xTool F2 Ultra laser engraver at the Aalto Fablab is PCB engraving. The process is not done entirely on the laser alone.
1. The PCB holes have to be drilled and the outline cut beforehand using one of the PCB production milling machines (SRM-20 or Bungard CCD/2).
1. The resulting cutout board is placed into xTool F2 Ultra and engraved using recommended settings.

## Safety

The xTool F2 Ultra laser engraver is equipped with an active air filter unit. Make sure it is on (manual or automatic) before starting engraving job.

## Cutting the PCB

Use Roland SRM-20 or Bungard CCD/2 machine to drill the holes and cut the outline of your PCB. Refer to the 
```
PCB milling with SRM-20
```
 and 
```
PCB milling with Bungard CCD/2
```
 guides if you need a refresher.

## Engraving the PCB

Given that the camera alignment is not entirely accurate for fine-detail PCB engraving, one has to split the engraving process in several steps:
1. Preparing source files in InkScape or other vector editor
1. Scoring (marking) the outline of the board on a base material
1. Placing the blank in the machine and refocusing the lens
1. Aligning the blank to the scored outline and running the engraving job

### Preparing the source files

You will need two source files. 
1. Outline of the PCB in vector format (SVG). You should crop the size of the document to the size of the bounding box of the outline. You can do that by selecting the outline in InkScape and choosing the Edit > Resize Page to Selection option

1. A black-and-white bitmap image with 1000dpi resolution, with black fill covering the areas that need to be engraved. 
1. 

### Scoring the PCB outline

1. Use the provided right angle jig to support alignment of the base. The base should be any kind of rectangular material, a thin aluminium sheet was used in this case
1. Focus the lens on top of the material using the automatic focus option. 

1. Import the SVG outline and the bitmap to be engraved. Align them so they overlap.
1. Score (mark) the outline: 
  1. Select outline and set the process to Score. Default settings are fine.
  1. Make sure the output of the bitmap process is off for now
  1. Send the job to the machine run it
  1. The result should look as follows

1. Engrave the PCB
  1. Put the PCB with a non reflective sticker so that the visible laser dots are on the sticker

  1. Run the auto calibration process

  1. Remove the sticker and align the PCB blank to the scored outline
  1. Select imported bitmap (make sure you do not move it accidentally) and set up the process using the recommended settings below
  1. Run the job. It will take about 5-10 minutes depending on the size of your board 

1. Use fine sanding paper to clear residue and wash PCB with soap

The resulting board should look as follows. This one is slightly misaligned. Better image to be done later.

Populated version. This took some fine-soldering effort, but demonstrates that it is possible to hand-solder very-fine-pitch components at the Fab Lab if you try.

## Recommended Settings

Use a 1000dpi black and white image for engraving. Black defines engraving area. You can think of it as white (no power) and black (full power). Try to make the image so it matches your board perfectly with no excess black areas.

| Key | Value | 
| Process | Engrave | 
| Dot duration (us) | 50 | 
| Power range (%) | 90 | 
| DPI | 1000 | 
| Pass | 2 | 
| Bitmap mode | Grayscale | 
| Engraving mode | Bi-directional | 
| Pulse width (ns) | 200 | 
| Frequency (kHz) | 48 |

---

# PCB Engraving with xTool F2 Ultra UV

Source: https://wiki.aalto.fi/spaces/AF/pages/462325981

For a step-by-step guide on getting started with PCB engraving using the xTool F2 Ultra UV click -> **
```
here
```
** <-

The xTool F2 Ultra UV laser engraver is perfect for PCB production in a Fab Lab setting. It is capable of engraving and cutting the PCB.

| Engraving | Cutting holes | Cutting outline | 
| 

 | 

 | 

 | 

### Preliminary HowTo

A full-blown how-to guide is in its works, but the first test has been done based on process documentation by [Svavar KonrÃ¡Ã°sson](https://class.academany.org/futures/microelectronics/2026/labs/isafjordur/students/hanndoddi/notes/uvlaser/).

In case the website is down, you can used the saved PDF versions below.
- 
- 

Here are xTool Studio example project files with all the settings needed.
- 
-
