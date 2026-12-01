# PCB Milling with Bungard CCD Milling Machine

Source: https://wiki.aalto.fi/spaces/AF/pages/362913780

# Introduction

This is a 3-axis milling machine, we usually use it to make PCBs at Aalto Fablab. You can install the bit on the machine, set the Gerber file to the tool path file, then the machine can remove the material on the board based on the tool path file.

The basic process for one-side PCB milling is:
1. Convert Gerber files to toolpaths using CopperCAM software
1. Load exported toolpaths in Bungard RoutePro 3000 software
1. Measure base plate thickness
1. Set up the material in the machine
1. Set the milling job origin
1. Install the 60 DEG engraver bit
1. Engrave the traces, also called isolation milling
1. Install the 0.8 MM router bit
1. Drill the holes and cut the board out
1. Clean up

## Milling Tools

We have two main tools available for PCB milling.
1. **60 DEG V-BIT** for isolation milling. You should assume that the minimum feature size for this tool is 0.4mm.
1. **0.8 MM ROUTER** for drills equal or larger than 0.8 mm in diameter and edge cuts (outlines).

For experienced users we have more specialized tools, e.g. **0.3 MM 30 DEG V-BIT**, available. Ask, but generally not recommended.

**You do not have to buy the tools.** We have them available at the Fablab.

## Materials

**Important!Do not mill** FR3, [FR4 (fiberglass)](https://en.wikipedia.org/wiki/FR-4). The produced dust is harmful for you and others using the machine. Consult staff if you are not sure what material you are using.

We strictly use FR1 or FR2 copper covered clads for PCB milling. You can purchase those from us. We have two types.
1. Single sided 20x15x1.5mm sheets.
1. Double sided 20x15x1.5mm sheets.

## The Computer

Use your Aalto username and password to sign into the computer connected to the machine. Use the shared account "aaltofablab" if you do not have an Aalto account.

# Tool Paths

We use **CopperCAM** software to create milling files. Gerber X2 variant is recommended to be used with the software.

Please refer to the [Creating Tool Paths with CopperCAM - for Bungard CCD Milling Machine](https://wiki.aalto.fi/display/AF/Creating+Tool+Paths+with+CopperCAM+-+for+Bungard+CCD+Milling+Machine) page to learn about creating tool paths for the machine.

Save as HPHL Plotter .plt file. Each tool should have a separate toolpath file (T1, T4 etc.)

# Material setup

1. You can find the necessary tools and accessories in the red drawer next to the machine.

1. Measure the thickness of the base plate first. Here a vernier scale caliper is used to do the measurement. Consult [Vernier Scale Wikipedia](https://en.wikipedia.org/wiki/Vernier_scale) page to learn more. In the case of the photo below, the measurement is **4.10 mm**. Note the value down for later. You will need it to configure your milling job in RoutePro 3000 software.

1. You can measure the thickness of the stock material too. According to the spec provided by the manufacturer (Bungard), it should be 1.6 mm. Again, consult [Vernier Scale Wikipedia](https://en.wikipedia.org/wiki/Vernier_scale) page if the measurement is unclear.

1. Use a metal scraper or sanding paper to scratch the surface of the copper stock, it removes a protective layer of wax that makes soldering more difficult. It is better to do it before milling as later it can result in ripping off thin traces.

1. Use paper tape to fix the copper stock on the MDF spoil board. Trim excess if necessary

1. The machine is opened by pressing the red button on the handle and sliding the door up. Make sure the door locks in place when opened.

1. The machine's axes are rotated by 90 degrees clockwise from the opening door. It means that y axis is along the door side and and x axis is across.

1. Place the material in the corner of the machine. Move the swiveling discs to fix the board in place tightly, use a designated allen key tool to tighten the screws

# Bit installation

1. Remove the safety pin installed in the machine. To release it, hold the spindle, press the grey knob on the top and rotate it counter-clockwise. Watch the video below.

1. Make sure you're using the right bit for your job and toolpaths and the bit is not broken. You can use a nearby microscope.

1. Put the milling bit in the colette all the way up. Secure the bit so it doesn't fall and break, the tips are fragile. Press the grey top knob and rotate it clockwise to tighten and lock the bit in place. 

1. Use the depth limiter attachment to limit milling depth to roughly 0.1 mm. Be gentle with the set-screw, avoid stripping the thread.

1. The depth limiter downward facing surface is going to press down the material and limit the cut depth as the tip of the tool will be always relative to the downward facing limiter surface.

1. 

# RoutePro3000 machine control

To create a new process:
1. **Wizard > Create > Printed Circuit Board

**
1. **Open** your CopperCam engraving layer (Tool 1, T1 .plt file) and drilling/cutting toolpath  (Tool 4, T4 .plt file) (you can select multiple files by pressing ctrl/shift)
1. **For Engraving - Tool 1, T1 .plt file

**
  1. **Side selection** > Top

  1. **Processing type** > Route
  1. **Material** - FR4 (Select FR4, but NEVER ACTUALLY USE IT in the machine, use ONLY FR2 stock material!)
  1. **Tool type** (Tool 1 for engraving)

  1. **Tool type **- V-Groove cutter 60 degrees
  1. **Diameter** - 0.2 mm
  1. **Depth** - 0.1 mm 
  1. **Spindle speed** 63000
  1. **Feed** - 750

1. **For drilling/cutting  - Tool 4, T4 .plt file

**
  1. **Side selection** > Top
  1. **Processing type** > Route
  1. **Material** - FR4 (Select FR4, but NEVER ACTUALLY USE IT in the machine, use ONLY FR2 stock material!)
  1. **Tool type** (Tool 4 for drilling and cutting)

  1. **Spiral **- patterned router
  1. **Diameter** - 0.8 mm
  1. **Depth** - 1.8 mm (thickness of the copper stock + around  0.2mm)
  1. **Spindle speed** 63000
  1. **Feed** - 400

1. In the **General** tab > **Base thickness **> Set to the **thickness** of the sacrificial underlaying MDF stock thickness

1. In the **Material** tab > Set the **size** of the copper stock and **thickness**

1. **Manual operation** > Use the **arrow keys** to set the X and Y origin position (REMEMBER THE X and Y are ROTATED 90 degrees clockwise from the door). 
The Z origin is calculated from the provided base and material thickness, no need to set it up here.

1. Click **Copy Position** to set the origin position (it copies the coordinates into the Offset field)

1. **Run CNC** > select the toolpath to mill

1. **Run CNC > Start

**
1. **Supervise the machine through the milling process**
1. When the first process is done, move the spindle to the home position, change the bit and select the next process/processes.

# Clean up

Remember to clean up after every time you finish using the machine.
1. release the discs and take out the left material. If the stock has enough material to be reused, put it in the red drawer, if not throw it away to the black bin (electronics)
1. Clean the dust in the machine. There is a vacuum cleaner nearby. Don't hit the installed milling bit with the vacuum head.

1. Take out the bit from the spindle. Install the security pin back in its place. Make sure all the bits are back in their original place.
1. Put all the tools back in the drawer.
1. Pay for the materials that you have used.

Thanks!

💡For more advanced techniques, consult the Fablab staff💡

## Demo Projects

Use these projects when demoing PCB milling capabilities.
-  (almost two-sided, with-vias, with-holes, graphics-included)

---

# Bungard CCD2 PCB Milling Machine

Source: https://wiki.aalto.fi/spaces/AF/pages/443029180

The Bungard CCD2 MTC is a precision CNC milling machine for prototyping printed circuit boards (PCBs), with a working area of 270 x 325 x 38 mm, a high-speed spindle running from 5,000 to 63,000 RPM, and positioning accuracy of 3.2 Âµm. Tool changes are semi-automatic (MTC): the software pauses the job and the operator swaps the tool by hand. The machine is controlled with Bungard's RoutePro3000 software, which processes drill and milling data generated from your PCB design files.

At Aalto Fablab, the machine is set up with two tools: a 60Â° V-bit for isolation routing, which cuts copper traces and pads directly from the design without etching chemicals, and a 0.8 mm router bit for drilling holes and cutting out the finished board outline.

## Permit

This machine requires the Bungard CCD2 PCB Milling Machine permit. Contact Aalto Fablab staff to book an introduction session.

## Booking

Use [Aalto Takeout](https://takeout.aalto.fi/?i=619822) to book the machine. 

## Usage

Use one of the available usage guides, depending on your context.
- 

## Materials

We have FR2 single-sided and double-sided copper clads in stock. You can purchase them using a credit card. Please consult our price list (TODO: ).create and link wiki price list

**Warning!** Use of own material such as FR4 copper clads is forbdden. If you are not sure if it is FR4 or not, that is a red flag already. 

## Communication

Here you can find machine supporting files, such as posters, short links, etc.

Short link: [https://urly.fi/4chK](https://urly.fi/4chK)

Printable poster: 

Poster source file:Â

---

# Creating Tool Paths with CopperCAM - for Bungard CCD Milling Machine

Source: https://wiki.aalto.fi/spaces/AF/pages/362916083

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

In order to keep the copper stock in place during cutting of the outline, it is necessary to design **tabs** - small bridges of material in the cutting line between the inner and outer shape, keeping them fixed together. After milling you can use a chisel or knife to break them.
1. Mouse over (don't click) over icon of Layer 5, beneath a hidden **Layer 6** which includes the outline should appear - click on it
1. Right-click on your outline contour, click **Add cutting tabs

**Select the width of the tabs, 1mm should be sufficient to keep the material fixed and allow easy breaking afterwards

1. Click on your outline in places where you want to add tabs. Usually one on each side is enough. Avoid adding them on curved parts

### Tool Library

Numbered tool definitions can be found in this section. CopperCAM will add numbers to exported files that match the tool numbers in the Tool Library.

We have two main tools that we use for PCB milling at the lab.
1. The 0.2-0.5mm 60deg V-bit for isolation milling.
1. The 0.8mm router bit for all drills starting from 0.8mm in diameter and contours.

For experienced users only we have 0.1-0.3mm 30deg V-bits. They are very brittle and can be broken very easily, thus not recommended. 

### Selected tools

Here you select what tools will be used for specific PCB milling stages.

Always check the name of the tool - the numbers may change!
1. **ENGRAVING TOOL**:This is the most important tool as it will be used for isolation milling. This is usually set to Tool 1 (0.2-0.5mm 60deg V-bit) or Tool 3 (0.1-0.3mm 30deg V-bit).
1. **HATCHING TOOL**: If you want to clear all the excess copper from the board. Use Tool 4 (0.8mm) for speed or leave it as Tool 1 for precision.
1. **CUTTING TOOL**: This is going to be used to cut your board out. Set it to Tool 4 (0.8mm router).
1. **DRILLING TOOLS**: We use only one single tool for drilling, thus select the **Use one single tool for all drills** option here. Use Tool 4 (0.8mm router) as the setting.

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
1. Hit OK and select where you want to save the tool paths. You can choose the base FileName for the project. CopperCAM is the default.  For Bungards milling machine, the format of filea is .plt - HPGL Plotter
1. CopperCAM is going to create a file for each of the tools used for milling the PCB.
  1. [FileName-T1.](http://FileName-T1.nc)plt corresponds to Tool 1 (0.2-0.5mm 60deg V-bit) in the Tool Library.
  1. [FileName-T4.](http://FileName-T2.nc)plt corresponds to Tool 4 (0.8mm router) in the Tool Library.

### Milling

-
