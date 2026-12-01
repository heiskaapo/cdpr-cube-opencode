# Vinyl cutting with Roland BN2-20A

Source: https://wiki.aalto.fi/spaces/AF/pages/349933034

Quick start guide:

---

# Getting started with Roland BN2-20A

Source: https://wiki.aalto.fi/spaces/AF/pages/362914516

# Preparing the machine

## Power On

Make sure the machine is on! If the power button in the top right corner isn't lit up you should press it to turn on the machine.

The cutter should be connected to the computer next to it with an Ethernet cable. Sign in to the "User" account with the password "coffeetime".

## Software

Open Roland DG Connect Hub.

Select the machine on the left and open BN2 Utility.

If the top of the window says "Load media" click on the Setup button, then select the material and click OK.

The setup should now be finished! The machine will start warming up and is ready to use.

# Preparing your file

You can use Inkscape or Illustrator for this step. .

## Illustrator

Open your design in Illustrator.

Select the vectors you wish to cut and set the color of the stroke to "CutContour" from the Roland VersaWorks swatch library. (Color Code #e6007e)

(
```
H
```

```
ere you can download an SVG example with the VersaWorks swatches
```
.)

Resize the artboard around your design leaving a small gap between the edges of the artboard and the vectors you want to cut. The printer head and the cutter are ever so slightly offset and may leave your finished sticker with a white line on one side, so it's a good idea to have your printed design extend a small amount beyond the cut vectors.

Open the Print dialog by pressing Ctrl + P and change the Media Size from "Defined by Driver" to "Custom". Doing this will resize the print to the size of your artboard. If you edit the size of your artboard the changes you made will not be reflected automatically in the Print dialog; to update the size simply click on the Media Size drop-down menu and select "Custom" again. Finally, make sure the selected printer is "VersaWorks_(BN2-20A)" and click Print!

## VersaWorks

Open VersaWorks. Your design from Illustrator will show up in the Job List here. The previous user may have left items on the list which you most likely want to remove by selecting them and pressing Delete.

Double click on your item on the list to open the Job Settings window. Click on "Get Media Width" to retrieve the width of the roll from the machine.

The vectors you set to be cut will show up as red dashed lines in this window. Make sure what you see matches with what you want to cut; if you notice you missed something you can go back to Illustrator and fix any issues.

If you want multiple copies of your design you can set the amount in the Print Properties. Click OK to close this window and proceed.

Back in the VersaWorks main window, the preview on the right shows you what the machine will print. If everything looks good go ahead and select your item from the Job List and click on the Print button on the bottom of the Job List.

# Printing

The machine will now start. You can look in the BN2 Utility window to see what the machine is doing.

First, it will make sure it's warmed up before it starts printing. This may take a few minutes. After it has warmed up it will start printing. Once it has finished printing it will let the ink dry and then cut the lines you selected. Once that is done it will cut and release the printed section of the roll.

Congratulations, you printed some stickers!

---

# Preparing your design with Inkscape

Source: https://wiki.aalto.fi/spaces/AF/pages/362917441

Open your design in Inkscape.

Inkscape does not support the spot colors VersaWorks expects. Instead, we need to select one from a list of colors in the printer settings and use that for cutting. In this example I picked magenta.
Select the cut vectors and set their stroke color to magenta or the color you chose. Note that the cut color can not be used as a vector fill color as it will get removed by VersaWorks.

Draw a temporary rectangle around your design leaving some room around the edges of your design.

Open the File menu and select Document Properties.

Click the Resize to content button.

Close the Document Properties window and delete the temporary rectangle.

Open the Print dialog by pressing Ctrl+P. Make sure "VersaWorks_(BN2-20A)" is selected and click on Preferences.

In the Printing Preferences window click on Advanced.

Select the RGB CutLine color you want to use for cutting. Click OK in the Advanced Options window, then click OK in the Printing preferences window, and finally click Print in the Print window.

That's it! [Continue in VersaWorks](https://wiki.aalto.fi/display/AF/Getting+started+with+Roland+BN2-20A#GettingstartedwithRolandBN220A-VersaWorks).
