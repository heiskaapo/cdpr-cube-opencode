# PCB Milling with Roland SRM-20

Source: https://wiki.aalto.fi/spaces/AF/pages/216943676

# Introduction

This is a 3-axis milling machine, we usually use it to make PCBs at Aalto Fablab. You can install the bit on the machine, set the Gerber file to the tool path file, then the machine can remove the material on the board based on the tool path file.

The basic process for one-side PCB milling is:
1. Set the file as a tool path file by CopperCAM
1. Set up the material
1. Install the milling bit
1. Run the process
1. Clean up

## Milling Tools

We have two main tools available for PCB milling.
1. **0.2-0.5mm 60deg V-bit** for isolation milling. You should assume that the minimum feature size for this tool is 0.4mm.
1. **0.8mm router** for drills equal or larger than 0.8mm in diameter and edge cuts (outlines).

For experienced users we have more specialized tools, e.g. **0.1-0.3mm 30deg V-bit**, available. Ask, but generally not recommended.

**You have to buy the tools.** We have them available at the Fablab.

## Materials

**Important!Do not mill** FR3, [FR4 (fiberglass)](https://en.wikipedia.org/wiki/FR-4). The produced dust is harmful for you and others using the machine. Consult staff if you are not sure what material you are using.

We strictly use FR1 or FR2 copper covered clads for PCB milling. You can purchase those from us. We have two types.
1. Single sided 20x15x1.5mm sheets.
1. Double sided 20x15x1.5mm sheets.

## Purchasing

Please refer to the  page.

## The Computer

Use your Aalto username and password to sign into the computer connected to the machine.

# Tool Paths

We use **CopperCAM** software to create milling files. Every Gerber can be used in this software.

Please refer to the  page to learn about creating tool paths for the machine.

# Set up the material

You can find most of the tools you need in the drawer which is under the table.
1. We have both one-side and double-side copper boards in Fablab. You can find them in the leftover box (REUSABLE PCB STOCK), which is put on top of the drawer. Contact staff if you need more material.
1. Use the double-sided tape to fix your board on the machine's working platform. You can find the tape in the first layer of the drawer

        

# Install the milling bit

1. open** VPanel for SRM-20** on the desktop. We use this software to control the machine.
1. Make sure that both sides are set to **G54**.
1. Setup âCommand Set :**NC Code**, Unit: Millimeters, Y axis using keypad: Move cutting tool to desired location â OK
1. Make sure the value of **Spindle Speed is one level before maximum setting.**
1. Use the arrow bottom to move the tool holder in the middle so it's easier to install the bit.
1. Usually, the order of the jobs is **engraving â drilling â cutting**. So in this example, we use Tool.1 fist to engrave the circuit.
1. Use the **hex key,** which is attached to the machine by a magnet, to install the bit on the tool holder. Don't tighten too much, just make sure the bit is fixed.
1. **Be careful to take and install the bit**, the tip of the bit is very fragile.

       

##  Set the Z-origin

1. Use the arrow button to move the bit close to the material's surface, but remember to leave some space for moving down later during the job.
1. Use the hex key to release the bit, moving the bit down till it slightly touches the material's surface, and tightening it again. 
1. Press **"Z" **button under Set Origin Point to set Z-origin. Select "Yes" to the pop-up message, then you will see the value of Z is "0.00mm"
1. Use the arrow button to move up the bit.

## Set the XY-origin

1. Make sure the bit doesn't touch the material.
1. Use arrow buttons to move the bit to the starting point you want. Remember the bit will start from the **bottom-left corner**.
1. Press **"XY" **button under Set Origin Point, and you will see that both values of X and Y are "0,00mm".

💡Tip: Choose the smaller steps for Cursor Step setting to move the bit more precisely.

## Import file

1. Cut â Delete All â Add
1. Choose the job file you need. Make sure the job is according to the milling bit you are using. If your files don't show up, try to change the file type to "All files (*.*)" â Output
1. Select "Resume" on the pop-up message.
1. Then the machine starts!

## Change the tool

After finishing the engraving job, we need to change the tool to do the drilling and cutting job.
1. You can press the **"View"** button to move the working platform closer to you. Use the vacuum machine and the brush to clean up the dust.
1. Replace the bit with Tool.2, which is for drilling and cutting.
1. Only repeat **Step 4.1. to reset the Z-origin, do not reset the XY-origin.**
1. Repeat Step 4.3. to start the job.

## **DONE!  **🎉🎉

1. Take out your board.
1. Remove the tap on the backside.
1. Finish!

# Clean up

Remember to clean up after every time you finish using the machine.
1. Take off the left material and remove the tape on the backside, putting it back in the leftover box.
1. Clean the dust in the machine.
1. Make sure the hex key and all the bits are back in their original place.
1. Put all the tools back in the drawer.

Thanks!

💡For more advanced techniques, consult the Fablab staff💡

# Troubleshooting

##  The drilling file didn't show the proper holes or show nothing

##  The engraving part wasn't engraved evenly

##  The engraving traces were too thin

##  About through-hole components and rivets

# Demo Projects

Use these demo projects to demonstrate SRM-20 use.
-  (almost two-sided, with-vias, with-holes, graphics-included)

Mainenance

Kris to fill in this.

---

# Creating Tool Paths with CopperCAM - For SRM-20 CNC Milling Machine

Source: https://wiki.aalto.fi/spaces/AF/pages/251583212

We use CopperCAM to create tool paths for PCB milling process at the Aalto Fablab. This assumes that you have your PCB design ready and are able to export Gerber files.

## Preparing Design Files

We recommend using KiCAD EDA to design your PCB and export Gerber files for PCB milling. A few things should be taken into account.
1. We generally recommend using 0.4mm trace width and clearance unless required otherwise.

  1. This is due the tooling available at the lab.
  1. Tools capable of less than 0.4mm clearance are very easy to break.
  1. Components that require less than 0.4mm pitch are generally hard to hand-solder.
  1. If you really need less than 0.4mm clearance, it is your own risk, you have been warned.

1. Make sure all your pads are either Circle or Rectangle type. CopperCAM has problems recognizing other types, such as Rounded Rectangle and Oval, for example.
1. Include outline in all layers to be exported. This is to make visual alignment of the layers easier if needed.
1. Use Gerber X2 format.
1. Use Gerber format for drills.

## Generating Tool Paths

Open CopperCAM and follow the steps below.
1. Go to **File > Open > New circuit** to open the first layer of your board.
1. There should be a message appearing. It asks you to confirm if the highlighted line is the contour path of your board. Click **Yes** if it is the case.
1. You can add up to 4 additional layers if you need with the **File > Open > Additional layer** option.
  1. This can be useful to import text layers. 
  1. To do this, add your text to one of the User layers.
  1. Select the User layer used during export.

1. Open drill file using **File > Open > Drills**.

Sometimes the layers are not lined up. You can use the Reference Pad functionality in CopperCAM to line them up again. Follow the instructions below.

1. Select front layer.
1. Right-click on the pad that you would like to match up with a drilling hole or another pad on another layer.
1. Select the **Set as reference pad** option.
1. Select the drill or other layer that you want to align.
1. Right-click on the pad that you want to align and select the **Adjust to reference pad** (#1 or #2 if you are using two pads to align).

It is important to have your board centered in the CopperCAM work area. This can be done as follows.
1. Go to File > Dimensions.
1. Set the Margin to 1mm.
1. Set the Z-thickness to the thickness of the material: 1.6mm usually, but ideally use a caliper to measure your board.
1. Hit OK.

Make sure that you have selected the right tools and post-processor to export .nc files for the machine you are using. 
1. Check the tool library in **Parameters > Tool library...**
1. Check the Selected tools in **Parameters > Selected tools...**

### Tool Library

Numbered tool definitions can be found in this section. CopperCAM will add numbers to exported files that match the tool numbers in the Tool Library.

We have two main tools that we use for PCB milling at the lab.
1. The 0.2-0.5mm 60deg V-bit for isolation milling.
1. The 0.8mm router bit for all drills starting from 0.8mm in diameter and contours.

For experienced users only we have 0.1-0.3mm 30deg V-bits. They are very brittle and can be broken very easily, thus not recommended. 

### Selected tools

Here you select what tools will be used for specific PCB milling stages.

1. **ENGRAVING TOOL**:This is the most important tool as it will be used for isolation milling. This is usually set to Tool 1 (0.2-0.5mm 60deg V-bit) or Tool 3 (0.1-0.3mm 30deg V-bit).
1. **HATCHING TOOL**: If you want to clear all the excess copper from the board. Use Tool 2 (0.8mm) for speed or leave it as Tool 1 for precision.
1. **CUTTING TOOL**: This is going to be used to cut your board out. Set it to Tool 2 (0.8mm router).
1. **DRILLING TOOLS**: We use only one single tool for drilling, thus select the **Use one single tool for all drills** option here. Use Tool 2 (0.8mm router) as the setting.

### Calculating Contours

Now that the software knows what tools are to be used for what process, we can proceed with calculating contours, in other words, tool paths for each of the tools. Take a closer look at the image below.

1. The **Calculate contours** button will calculate the tool paths for isolation milling.
1. When clicked, a modal titled **Set contours** will appear. It will show what tool is used for isolation milling, at what depth it will cut and what is the clearance it will leave behind.
1. Set the **Number of successive contours**. It defines the clear space around the traces of the board. The higher the number, the more copper will be removed. 3 is a good number to start with here.
1. **Extra contours around pads** defines the number of extra contouring around pads. 0 or 1 works here for most designs.
1. You want to leave the **Force isolation between close pads** option checked.
1. You usually want enable the **Apply to all layers** option.

### Exporting Tool Paths

Take a closer look at the image below.

1. Select the **Mill** icon in the tool bar.
1. A modal titled **Output** is going to appear.
1. You need to select the processes you want to export. 
  1. **Engraving layer #1** is the normally always selected.
  1. **Drilling** (single tool) is normally also always selected.
  1. **Cutting out** is also normally selected.
  1. Make sure you leave the **Mirror X** option **UNCHECKED**.

1. Select **South-West corner** as the XY zero point.
1. Hit OK and select where you want to save the tool paths. You can choose the base FileName for the proejct. CopperCAM is the default. 
1. CopperCAM is going to create a file for each of the tools used for milling the PCB.
  1. FileName-T1.nc corresponds to Tool 1 (0.2-0.5mm 60deg V-bit) in the Tool Library.
  1. FileName-T2.nc corresponds to Tool 2 (0.8mm router) in the Tool Library.

### Milling

- 
```
PCB Milling with SRM-20
```

- 
```
PCB Milling with MDX-40
```

---

# PCB Milling with Roland MDX-40

Source: https://wiki.aalto.fi/spaces/AF/pages/251582860

**Attention!** Read this carefully again if you have been using the machine before August 2023.

Generally PCB milling machines are available for Aalto University students and staff free of charge. You have to pay for the tools and materials, and the way payments are processed depend on the context the lab is used. Read more below.

## Milling Tools

We have two main tools available for PCB milling.
1. **0.2-0.5mm 60deg V-bit** for isolation milling. You should assume that the minimum feature size for this tool is 0.4mm.
1. **0.8mm router** for drills equal or larger than 0.8mm in diameter and edge cuts (outlines).

For experienced users we have more specialized tools, e.g. **0.1-0.3mm 30deg V-bit**, available. Ask. 

**You have to buy the tools.** We have them available at the Fablab.

## Materials

**Important!Do not mill** FR3, [FR4 (fiberglass)](https://en.wikipedia.org/wiki/FR-4). The produced dust is harmful for you and others using the machine. Consult staff if you are not sure what material you are using.

We strictly use FR1 or FR2 copper covered clads for PCB milling. You can purchase those from us. We have two types.
1. Single sided 20x15x1.5mm sheets.
1. Double sided 20x15x1.5mm sheets.

## Purchasing

Please refer to the  page.

## The Computer

Use your Aalto username and password to sign into the computer connected to the machine.

## Preparing Files

We recommend using KiCAD EDA to design your PCB and export Gerber files for PCB milling. A few things should be taken into account.
1. We generally recommend using 0.4mm trace width and clearance unless required otherwise.

  1. This is due the tooling available at the lab.
  1. Tools capable of less than 0.4mm clearance are very easy to break.
  1. Components that require less than 0.4mm pitch are generally hard to hand-solder.
  1. If you really need less than 0.4mm clearance, it is your own risk, you have been warned.

1. Include outline in all layers to be exported.
1. Use Gerber X2 format.
1. Use Gerber format for drills.

## Tool Paths

We use **CopperCAM** software to create milling files. Every Gerber can be used in this software.

Please refer to the [Creating Tool Paths with CopperCAM](https://wiki.aalto.fi/display/AF/Creating+Tool+Paths+with+CopperCAM) page to learn about creating tool paths for the machine.

## PCB Milling

Use VPanel to load the G-code files. Important: make sure that it is set up to work in NC code mode.
1. Open **VPanel**
1. Click **Setup**
1. Select **NC Code** option
1. Click **OK**
1. Make sure **G54 **is selected in two locations in the VPanel user interface.
  1. Dropdown in the top-left corner of the VPanel interface.
  1. Next to the Set Origin Point label, center-right of the VPanel interface.

### Setting the Origin Point

It is important to set the origin point for all three axes before you start milling. It will be the 0,0,0 coordinate in physical space. It is usually the south-west corner of your circuit board. Follow these steps to set up the origin point. 
1. Load your tool in the collet all the way up to the stopper ring. Tighten the set screw.
1. Use the X and Y controls to position the tool above the desired origin point.
1. Use the Z axis controls to lower the tool so that it stops approximately 2mm above the surface.
1. Open the set screw so that the tool drops and touches the surface of the material.
1. In the** Set Origin Point** area in VPanel, select the Set **XYZ Origin** option and click Apply.
1. You should see the X, Y and Z values in the top left corner of the VPanel interface becoming 0.00.
1. Use the Z controls to move the tool up a bit before you start cutting.

If you are changing the tool to drill holes or cut the board out after isolation milling, make sure you set the origin point for the Z axis only.
1. Load the new tool in the collet all the way up to the stopper ring.
1. Use the X and Y controls to move it above a untouched place above the material.
1. Use the Z axis controls to lower the tool sot that it stops approximately 2mm above the surface.
1. Open the set screw so that t he tool drops and touches the surface of the material.
1. In the **Set Origin Point** area in VPanel, select the Set **Z Origin** option and click Apply.
1. You should see the Z value in the top left corner of VPanel interface becoming 0.00.
1. Use the Z controls to move the tool up a bit before you start cutting.

### Milling

Do the following to load and start the job. You should do this for each tool separately.
1. Click **Cut..** button in the bottom-left corner of the VPanel interface.
1. Click **Delete All** button to clear all previous jobs.
1. Click Add button to add your job.
1. Navigate the file system to find your job file.
1. Click **Output** button to start the job.
1. Click **Quit Cutting** button in case something goes wrong or the red safety switch on the machine.
1. Generally wait until Quit Cutting button becomes unclickable before doing anything else at the end of your cut.

CopperCAM adds tool number to the files it generates. T1 matches tool 1 and T2 matches tool 2. To make sure what those tools are, go to **Parameters > Tool library... ** in CopperCAM.
