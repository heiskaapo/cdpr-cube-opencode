# Vinyl Cutting with Roland GX-24

Source: https://wiki.aalto.fi/spaces/AF/pages/216943697

Quick start guide: 

# Introduction

The Roland GX-24 is a vinyl cutting machine that is capable of cutting materials such as vinyl, heat transfer film, and copper (to produce flexible circuit boards). It has a maximum cutting width of 610mm and can handle materials up to 0.8mm thick. The machine is equipped with a blade-sensor system to ensure accurate cuts, and a media handling system to minimize material waste. It is user-friendly and compatible with various computer platforms and software options, making it suitable for small sign-making businesses, hobbyists, and university students studying design. Its compact size, versatility, and precision cutting capabilities make it a valuable tool in the design process.
- [Roland GX-24 vinyl cutter product page](https://www.rolanddga.com/support/products/cutting/camm-1-gx-24-24-vinyl-cutter)

# Access

You need a permit to use the vinyl cutter. Please follow the steps below to acquire the permit and start cutting.
1. Book an introduction session using the [booking system](https://outlook.office365.com/owa/calendar/AaltoFablabOrientation@aaltofi.onmicrosoft.com/bookings/s/Nm5Vaw_cgUqqMWbiFftoIg2) or contacting [Fablab staff](https://studios.aalto.fi/fablab/#enhancedtextwidget-75) directly.
1. Use [takeout.aalto.fi](https://takeout.aalto.fi//606027) to book your cutting time.

# Cutting Process

Follow the steps below to start cutting.

## Set up the material

The width of the material needs to be 50mm ~ 700mm, and the length is better to be longer than 100mm.
1. Press the power button on the bottom-left corner to turn on the machine.
1. Press the loading lever down so the rollers will be raised up. There's a gap to let you input the material.
1. There're 3 modes of loading material:
  - Roll: For long and big materials, you can load the material from** the backside.** The machine assumes you already considered the height of the material in your design so it only measures the width of the material. The origin of the cutting will be the place where you fix the material.
  - Piece: For small materials, you can load the material from **the front side. **The machine will measure the width and height of the material.
  - Edge: Same as the roll, but the origin of the cutting will be the edge of the material no matter where you fix the material.

1. Insert the material, and make sure:
  - Both pinch rollers are under the white mark area.
  - The material covers the light sensor.
  - Two pinch rollers are at the edge of your cutting area because the machine measures the distance between two rollers as the width of the material.

1. Lift up the loading lever to fix the material.
1. Select the mode from the operation panel by â²â¼ â ENTER, the machine will start to measure the material and stop at the origin. The result of the measurement will show on the screen.

## Set up the computer

If you are using the Aalto Fablab vinyl cutter the first time, make sure you follow these instructions to set up your user account on the associated Windows computer. 
1. Pres Ctrl + Alt + Del and log into the computer using your Aalto University credentials.
1. Open Windows Explorer to be able to navigate the file system.

1. Go to C:/Program FIles (x86)/CutStudio and double-click on CutStudio.exe. 

1. Make sure the application runs and close the window.

1. Restart Adobe Illustrator in case it is open.

## Set up your design file

We use Adobe Illustrator to make design files.
1. Open Adobe Illustrator by clicking on Windows icon and looking it up in the program menu.

1. Use your Aalto University credentials to log in. 
1. Open an existing Adobe Illustrator project or create a new project. Then, import your graphics using File â Place.
1. Set the size of the artboard the same as the measurement result from the machine.
1. Make your design a **close shape** that is **filled with color**.
1. Set your cutting on the Roland CutStudio panel: (if you don't see the Roland CutStudio panel, go to Window â Extensions â Roland CutStudio).
1. Set the Model to GX-24.
1. You can also edit your design by Scaling, Rotate, and Mirror in the Roland CutStudio panel.
1. Preview: Manual update or Auto update
1. Press the button which is a machine icon on the top-left corner.

1. Roland CutStudio will open with your design visible there.
1. Press the Cuting button in Roland CutStudio.

1. Make sure that Roland GX-24 is selected in the dialog, click OK and the machine will start to cut!

## After cutting

Here is the process after cutting the normal sticker vinyl:
1. Press **MENU** and see **UNSETUP** on the screen â **ENTER**, and the blade will go back to the initial place.
1. Cut out your cutting part.
1. Remove the unused part.
1. Cover your cutting part with the transfer tape, you can use a specular to help the tap to attach the sticker tightly.
1. Rip off the transfer tape, paste it on the place you want, then remove the transfer tape. You can use a specular to help the sticker attach to the surface tightly before removing the tape.

Different materials have different post-process, you can consult the Fablab staff for more information âºï¸

👋 Don't forget to clean up after using the machine. 👋

##  Other settings

###  Force and Speed

To cut different materials, you can adjust the cutting force and speed from the operation panel.
- More force to cut deeper.
- It is better to use a larger force with a slower speed.

1. Press twice Menu.
1. Use â²â¼ to select **Condition**, and use â¶ to enter this setting.
1. Use â²â¼ to select **Force **or **Speed**, and use â¶ to enter this setting.
1. Use â²â¼ to adjust the value, and press **ENTER** to set the value.
1. Use â to go back.

###  Change the blade

To cut different materials, there're various blades. If you find that you can not cut through your material even after adjusting the force and speed, you can consult the Fablab staff to change different types of blades.

---

# Getting started with Roland GX-24

Source: https://wiki.aalto.fi/spaces/AF/pages/369787515

# Preparing the machine

## Power on

Press the power button to turn on the machine if it's not on. The button will light up blue when it's on.

## Load the material

Insert your material in the machine and move the rollers to the edges of the material. You can move the rollers by reaching behind the machine and moving them from there. Place the rollers on the areas marked with white.

Lift the lever on the back to lock the material in place.

Use the up and down buttons on the machine to select if you are using a roll of vinyl or a piece and then press the enter button to confirm. Be careful and select the right one! The machine will then measure the width of your material and if you selected piece it will also measure the length of the piece.

# Preparing your design

## Inkscape

Open your vector design in Inkscape. 

Open the File menu and select Document Properties.

Click the Resize to content button.

Close the Document Properties window. Your design should now fit exactly within the bounds of the document.

Open the Print dialog by pressing Ctrl+P. Make sure "Roland GX-24" is selected and click on Preferences.

## Printing Preferences

Update the Cutting Area by clicking on the Get from Machine button. If you loaded a piece both width and length will be updated; if you loaded a roll then only the width value will update.

The machine coordinates and the Rotate setting are a little counterintuitive but with these examples you should understand how it works. In the pictures below the cyan rectangle is the Cutting Area.

Rotate Off: the green dot is where the top left corner of your document will be.

 

Rotate 90deg: the red dot is where the top left corner of your document will be.

Using the 90deg option is recommended, select that in the Printing Properties window and then click OK.
The only thing left to do now is click the Print button and the machine will then start cutting.

# Finishing

Once its done cutting, release the lever and take out your material and cut off a piece containing your design.

Remove the parts that are not in your design.

Apply transfer tape.

Finally, apply your design in vinyl form.

Congratulations, you've made a vinyl sticker!
