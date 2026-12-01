# Laser Cutting with Epilog Fusion Pro 48

Source: https://wiki.aalto.fi/spaces/AF/pages/159758667

Here you can find information about the [**Epilog Fusion Pro 48 laser cutter**](https://www.epiloglaser.com/laser-machines/fusion-pro-laser-series/) and how to start using it at the Aalto Fablab.

**Table of Contents**

# Start the machine

## Enable fume extraction

**Very Important!** Make sure that the ventilation and **fume extraction is on**. Turn the fume extraction rotary timer switch to its maximum position clockwise.

## Turn on laser cutter (physical key)

Use the physical key switch to turn on the laser cutter. Turn the key clockwise so that it aligns with position "I" as seen in the image.

Unlock the FabMan safety device by touching the screen with the attached plastic card. This will activate laser cutter power supply.

## Confirm your presence 

Unattended use of laser cutter is not permitted. The FabMan safety device will ask you to confirm presence every five minutes or so. It will start blinking and then beeping.
- Press the â "I am here" button on the FabMan to confirm presence.
- If you fail to do so, FabMan will cut the power to the laser cutter and you will need to restart the whole process.

Wait for the laser cutter to finish initialization, during which you will see the laser head move left and right and stop on the top-left (North-West) corner in the end.

# Set up material

Open the lid of the laser cutter and insert your material. You can find what kind of materials are safe**[here](https://wiki.aalto.fi/display/AF/Laser+Cutter+Materials)**.
- Make sure that you know the size, type, and thickness of the material.
- Close the lid slowly and carefully.

# Login into the computer

- Use your** Aalto account **to log in to the laptop. If you can't log in, try to connect the Wi-Fi to "aalto".
- If login is unavailable, hover top right part of the screen and a dialog with "Logout Current User" button should appear.
- Sometimes the dialog does not appear, in that case long press the power button to restart the computer.

# Prepare your design

## Prepare your design in Adobe Illustrator

Search for **Adobe Illustrator **and open it. If it asks you to log in, you can use **Aalto email** to log in to Adobe Illustrator.

Open a new file or open your own file. Make sure that the document color mode is set to **RGB (you can check it under File / Document Color Mode)**.

### Prepare your design for cutting

1. Ensure the lines you want to cut are **0.01mm thick (stroke = 0.01mm).**
1. Make sure the area you want to cut only has an outline without filled color.

### Prepare your design for engraving

1. Make sure the area you want to engrave is filled with color.
1. Make sure the area you want to engrave doesnât have an outline (no stroke).

💡Tip 1: If you want to engrave some texts: select the texts â right click â** create outline**, then you can convert texts to vector shapes.

💡Tip 2: If you want to engrave a very thin line, you can set it as a cutting job but donât cut through the material.

💡Tip 3: If you want to do different jobs on one design file. For example, some parts are for engraving, some parts are for cutting. You can set different colors for different parts, so you are able to set the job separately later.

💡Tip 4: The laser cutter uses a laser beam to burn out the material so please consider the kerf that may cause. You can cut a few little pieces before starting the real cutting job. Measure the difference between the size in Illustrator and the actual pieces.

Here is an example design: 2 cutting outlines & 2 engraving areas

###  Send your design to the software of the laser cutter

After you finish your design
1. File â Print âPrint.
1. Do the same setting as in the below picture â Print
1. The file will be sent to the laser cutter's software, and the window should pop up automatically. If you don't see the popped window, you can open it from the taskbar.

## Prepare your design in Inkscape

Inkscape is a free vector editing software you can download on your own device or use from the laptop in the laser cutting room. 

Open Inkscape and create a new document. You can choose from presets or set your custom dimensions. **Make sure you're working in "mm"s.**

You can also change the settings to mm's after opening the file, from **File > Document Properties > Display**

### Prepare your design for cutting

1. Ensure the lines you want to cut are **0.01mm thick (Fill and stroke > stroke style > width = 0.01mm).**
1. Ensure the lines you want to cut have **stroke paint.** Any color works. **(Fill and stroke > stroke paint > flat color). **
1. Make sure the area you want to cut only has an outline without filled color. **(Fill and stroke > fill > no paint).**

### Prepare your design for engraving

1. Make sure the area you want to engrave is filled with color. **(Fill and stroke > fill > flat color)**
1. Make sure the area you want to engrave doesnât have an outline **(Fill and stroke > stroke paint > no paint) & (Fill and stroke > stroke style > width = 0 mm).**

💡Tip 1: If you want to engrave some texts: select the texts, go to **Path > Object to Path. **Which allows you to convert texts to vector shapes. You can check if this has worked through the right side panel. You should see the symbol for "path" near object. (See visual below)

💡Tip 2: If you want to engrave a very thin line, you can set it as a cutting job but donât cut through the material.

💡Tip 3: If you want to do different jobs on one design file. For example, some parts are for engraving, some parts are for cutting. You can set different colors for different parts, so you are able to set the job separately later.

💡Tip 4: The laser cutter uses a laser beam to burn out the material so please consider the kerf that may cause. You can cut a few little pieces before starting the real cutting job. Measure the difference between the size in Illustrator and the actual pieces.

**Here is an example design: 2 cutting outlines & 2 engraving areas:**

### Send your design to the Epilog Software

After you finish your design,
1. Go to **File > Print**
1. Select **Epilog Engraver **as the printer
1. Click **Print**

Epilog software should open automatically and you should see your design in the software.

# Send job to laser cutter

## General settings

1. Drag your design to where you want to cut and engrave on the material.
1. On the right side panel, set **Auto Focus** to **Plunger**, so the laser head will detect the thickness of the material automatically

## Configure engraving job

There are three parameters that will affect how the laser cutter does the engraving job:

- Resolution: The unit is DPI, which means Dots Per Inch. Like the density of laser pulse in an area. Higher resolution can make finer engraved images.
- Speed: How fast the laser head moves on the material. With the same power, lower speed can make deeper engraving.
- Power: How strong the laser goes to the material. With the same speed, higher power can make deeper engraving.

💡Tip 1: Click the top-right folder icon and open the material library. Here are the presets for different materials, you can choose what is suitable for your case.

💡Tip 2: If you want to use different settings on different areas, go to split by and choose color, then the job will be separated by the color setting.

## Configure cutting job

There are three parameters that will affect how the laser cutter does the cutting job:

- Speed: How fast the laser head moves on the material. With the same power, lower speed can make deeper engraving.
- Power: How strong the laser goes to the material. With the same speed, higher power can make deeper engraving.
- Frequency: How many laser pulses are emitted in a certain time. For example, because you need a higher temperature to get a smooth edge of acrylic, you need a higher frequency.
- Same as the engraving job, you can use the setting from the library and split the job by colors.

💡Tip 3: The laser cutter will do the jobs from the top to the bottom of your job lists. You can change the order by dragging a job up and down to another job. The only thing that you cannot change is that the engraving job is always before cutting jobs.

💡Tip 4: Because cutting and engraving jobs are both affected by more than one parameter, different combinations of the parameter's value can get a similar result. You can use the preset from the library as a starting point, and change a parameter every time you test till you get a satisfactory result.

## Send job to laser cutter

1. After setting all the jobs, click **Send to JM **on the bottom right, and a window will pop up. Select **Job** tab.
1. Choose your job which should at the first one on the list.
1. Click the **Quick Print button (a printer icon) **on the top-right corner
1. You can see your job on the laser cutter's display. Select it and press the start button, now the laser cutter should start your job 🎉🎉🎉

**The outcome of this example**

#  When the job is finished

- Remember to take out your material.
- Clean up the working area.
- Press "X" button on the red machine to turn off the laser cutter

# Troubleshooting

## Auto focus doesn't work

If you see this message show up on the laser cutter's display, that means the laser head cannot get the proper focus distance by itself. Press **Cancel** to stop the job.

So we can use **manual focus** to get the proper focus distance
1. Select the **Jog Menu** on the display, then you can move the laser head by the joystick. Move it to your material.
1. Select the second button from the left, which is **Focus Menu. **Use the joystick to rise up a little bit of the working table (the metal grid platform)
1. Open the lid and put a metal stick that is next to the laser head down. The stick should touch the material at some angles.
1. Use the joystick to move the working table down, trying to make the stick as straight as possible and still touch the material.
1. Try to adjust the working table up and down a few times, making the stick go straight and touch the material's surface.
1. Now you get the proper focus distance! **Put the stick back.** It's can be fixed on a magnet.
1. Choose the Job Menu on the display, select your job, and press the Start button.
1. Select **Ignore** this time when the message pops up, and the laser cutter will start your job.

# Files for material testing

💡For more advanced techniques, consult the Fablab staff💡

# Quiz

Take the quiz to test your knowledge. You will need to take the test at the end of the introduction session. You will repeat the test until you get 5/5 score. This has been implemented since 2026 Autumn Semester. Use QR code below or [click here](https://fablab.aalto.fi/quiz/laser_epilog/) to open the quiz!
