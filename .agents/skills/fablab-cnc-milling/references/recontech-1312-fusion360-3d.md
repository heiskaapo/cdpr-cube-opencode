# Bonus: Autodesk Fusion 360 workflow

Source: https://wiki.aalto.fi/spaces/AF/pages/376112048

**I would prefer to use Fusion 360 to prepare the design for machining instead of Vcarve. How can I do it? Solution**
1. Add Plug-in
1. Add tools to Fusion 360 tool library 
1. Prepare the stock
1. Milling operations and simulation 
1. Export  

Details below. 

## Add Plug-in 

Follow this step if your design requires dog-bones. 

In the **Design** work-space, go to **Utilities** tab, then** Add-ins**, then **Fusion App Store**. 

**Download** the Nifty Dogbone plugin. It is only a trial version, or you can purchase it if you want. Open to install it. 

Once it is installed, go to **Utilities** tab, then** Scrips and Add-ins, **the add-in will be listed there and you can toggle it on. 

You can access in from the **Design** workspace. See **Modify** and **Nifty dogbones**. 

You can add dog-bones in this way.

If you are using a 3mm tool, set 4mm **Tool Diameter**.

If you are using a 6mm tool add 7mm **Tool Diameter**. 

For this tutorial, however, I will not be using dog-bones. 

## Add tools to Fusion 360 tool library 

For this step, the objective is to add a 3mm and a 6mm tool to Fusion 360, so that we can simulate the tool paths. So, let's do that. 

**GETTING STARTED **

Fusion 360 has different work-spaces. By default, the **Design** workspace is usually open, but you need to open the **Manufacture** workspace.

Next, click on the **Tool Library** icon in the top bar.

Inside the Tool library, there is a **Fusion Library** and a **Local > Library**. We need to copy some tools from the Fusion Library to the Local Library. 

Therefore, in the Fusion Library, see the **Tool Category** and choose **Milling**. 

Choose the **Type** as***Flat End Mill*, **and the **Unit** as ***Millimeter***. 

Next, click on the** 3mm (3mm Flat Endmill)**, and **Copy Tool** using right-click, for example. 

Once copied, navigate to the **Local > Library** and **Paste Tool**. 

You can repeat this step for the 6mm (6mm Flat Endmill).

Next, we need to specify the tool settings. 

**3MM TOOL SETTINGS FOR A PLYWOOD SHEET ONLY**

Double-click on the 3mm tool in the **Local > Library**.

You will be presented with six tabs: 1) ***General*;** 2) ***Cutter***; 3) ***Shaft***; 4) ***Holder**;* 5) ***Cuttingdata***: 6) ***PostProcessor*** 

We need to make a few changes to some of these tabs. You can copy or paste, or adjust as necessary. 

**1) General tab**

| 
 | 

**3mm** | 

**6mm** | 
| Description | 

3mm_SOFT-WOOD_Flat Endmill  | 

6mm_SOFT-WOOD_Flat Endmill  | 
| Product ID | 

FSH032.0200.10H20 | 

FSH062.0600.21 | 
| Product link | 

[https://www.sorotec.de/shop/Cutting-Tools/sorotec-tools/2-flute-mills/END-Mill-WOOD/](https://www.sorotec.de/shop/Cutting-Tools/sorotec-tools/2-flute-mills/END-Mill-WOOD/) | 

[https://www.sorotec.de/shop/Cutting-Tools/sorotec-tools/2-flute-mills/END-Mill-WOOD/](https://www.sorotec.de/shop/Cutting-Tools/sorotec-tools/2-flute-mills/END-Mill-WOOD/) | 

**2) Cutter **

| 
 | 3mm | 6mm | 
| Number of flutes | 2 | 2 | 
| Overall length | 50 | 57 | 
| Length below holder | 30 | 37 | 
| 

Shoulder length | 20 | 21 | 
| 

Flute length  | 10 | 21 | 

**3) Shaft **

Nothing to change here. 

**4) Holder **

Here you can **Remove Holder**, find the **Default holder**, and click **Select Holder 5) Cutting data **

| 
 | Extra note | 3mm | 6mm | 
| **Spindle speed** | *Based on Fab lab recommendations* | 16000 | 16000 | 
| **Feed per tooth ** | *Based on Sorotec tools (see table)* | 0.035 | 0.060 | 
| **Plunge rate** | Based on feed-rate; 1/4 of feed-rate | 280 | 480 | 
| **Stepdown **(*enabled*) | Based on tool diameter; Half of tool diameter | 1.5 | 3 | 
| **Stepover **(enabled)** ** | Based on tool diameter; 40% of tool diameter | 1.2 | 2.4 | 
| **Coolant** | Not applicable to machine | Disabled | Disabled | 

**6) Post Processor **

Nothing to change here

**END OF STEP**

## Prepare the stock 

Here is a simple part that I will show how to machine. It will require a **2D Pocket** and a **2D Contour** operation. 

In the **Manufacture** workspace, choose **Setup > Create Manufacturing model. 
**

Once you do that, there will be a **Manufacturing model **in the tree. 

Double-click on it to isolate/edit this model! 

We now add a **New Component** to at the top level and call it 'Plywood sheet', for example.

With this component as the active component, we then simply draw the sheet size that you want to use, anywhere. 

Here is the sheet I drew. It is the same thick as the design, 18mm. 

**ARRANGING** 

Then, go to **Modify** and **Arrange. 
**

This will open a dialogue box with two tabs: 1) **Objects**; and, 2) **Envelopes**. 

You need to play around with the orientation a bit here, but these are the basics. 

In **Objects**, set **Components** as the design you want to cut out. Disable **Create Copies** if you wish. You may need to **Change the *Direction of Object Placement*** by clicking on the arrow. You may also want to change the **Global Rotation** to** 180 Only**, for example. 

In **Envelopes**, set **Plane/Sketch/Face** as the *Plywood sheet*. The **Frame Width** and** Object Spacing** can be 25mm. You may need to **Flip Envelope**. 

Click **OK**, when ready. 

Then, **Finish Edit** to return back. 

**SETUP**

With the *Plywood Sheet* component highlighted in the tree, then, select the **Setup** icon. 

This will open a dialogue box, with three tabs: 1) **Setup**; 2) **Stock**; 3) **Post Process **

First, in the **Stock** tab, put the **Mode** to ***From Solid***, andsimply** select** the plywood sheet in** Stock Solid. 
**

Second, in the **Setup** tab, set the Stock Point. The Stock point acts as XYZ when we machine. We want to start the job from the top of the material, and in the bottom left corner, so we select that point. 

However, the coordinate system is pointing in the wrong direction still. To fix this, in the **Setup** tab, we set the **Orientation** to **Z axis/plane and Y axis. 
**

First, we select the **Y axis** and pick the edge we want. In this case, it's the top left edge of the plywood.

Second, select the Z axis and pick the edge we want. In this case, it's the far-left vertical edge of the plywood. 

The **Stock Point** may move again, but we simply set the **Stock Point** back to where it should be. 

The coordinate system (XYZ) should look like follows.

  

Finally, in the **Setup** Tab, choose the **Model** as the bow-tie.

And, it is important to in the** Post Process** tab to set **WCS Offset** as 1. You may get an error later on otherwise.

Hit **Ok**. 

##  Milling operations and simulation

During this step, we set the milling operations and simulate the process.

Firstly, we hide the Plywood sheet part, so that we only see the bow-tie. 

**ADDING THE POCKET OPERATION**

Next, we start with a** 2D Pocket** operation. 

| **2D pocket** | 

 | 

This will open a dialogue box with multiple tabs: 1) **Tool**; 2) **Multi-axis**; 3) **Geometry**; 4) **Heights**; 5) **Passes**; 6) **Linking. 
**

We only need to change a few settings here, in **Tool** and in **Geometry**. 

In **Tool**, simply select the tool from your library. (e.g., the 6mm tool we set-up earlier). 

Then in **Geometry**, we simply select the face we want.

Lastly, it is important to set the pass depth. We did add a Stepdown to each tool already, but you need to add it again here. 

In the **Passes** tab, enable ***Multiple Depths***, and set the ***Maximum Roughing Stepdown*** to half of the tool-width. 

If you are using a 3mm tool, set it to 1.5mm. 

If you are using a 6mm tool, set it to 3mm. 

Hit **Ok**!

**ADDING THE COUNTER OPERATION**

Next, we add a **2D Contour.** 

| 

**2D contour ** | 

 | 

This time, we select the *bottom edge* of the piece in the **Geometry** tab. 

We also enable **Tabs** here this time. 

**Tab Width** can be 7mm and **Tab Height** can be 3mm, for instance. 

Using the Tab Positioning, we can choose **Number of Tabs**, and enter a value. 

Again, it is important to set the pass depth. We did add a Stepdown to each tool already, but you need to add it again here. 

In the **Passes** tab, enable ***Multiple Depths***, and set the ***Maximum Roughing Stepdown*** to half of the tool-width. 

If you are using a 3mm tool, set it to 1.5mm. 

If you are using a 6mm tool, set it to 3mm. 

After that, you can click **OK** to close the dialogue box.

**EXTRA NOTE**

There should be a tick mark on the left side of each tool-path in the tree. 

If you change your design, you may need to correct the tool-paths again. Right-click on the path in the tree and hit **Generate**. It is also available from the **ACTIONS** in the top bar. 

**SIMULATING THE OPERATIONS**

Highlight the two tool-paths in the tree. 

Then, in the **ACTIONS**, find **Simulate**.  

It will open a **Simulate** dialogue. 

Hit the **Play** button to see the simulation. 

##  Export

In the **SETUP**, click **Create NC Programme**. 

You can edit the **File name**, if you wish. 

 

 Set **Post** as **Mach3Mill**. 

 

Fusion 360 may ask you to save this profile. Choose your local library, for instance. 

 

Then in the **Operations** tab, simply ensure the tool-paths are enabled before you hit **Post**. That being said, you may Post multiple times, if you are using different tools, for instance. 

Right-click on NC program in the tree to find the folder of the file.

The file can now be loaded directly into the Mach3Milling software at the CNC room. 

**Load G-code** and search for your **.tap** file. You might need to ensure the the **File Types** is set to All files or it might not show. 

Please follow the other pages to learn how the machine is set-up, but here was the result. 

In the end, I added the dog-bones. You can see the four dog-bones in each corner.Â

---

# Bonus 2: Autodesk Fusion 360 (More)

Source: https://wiki.aalto.fi/spaces/AF/pages/376114195

In Autodesk Fusion 360, there are eleven **2D milling strategies**. There are also **Drilling strategies**. 

| **2D pocket** | 

 | 
| 

**2D contour ** | 

 | 
| 

**2D Adaptive clearing** | 

 | 

| 
 | 
 | 

| 

3 | 

Face  | 

 | 

A full list of **2D Milling strategies** can be found here: 

[https://help.autodesk.com/view/fusion360/ENU/?guid=MFG-2D-MILLING-OVERVIEW](https://help.autodesk.com/view/fusion360/ENU/?guid=MFG-2D-MILLING-OVERVIEW)

| 

9 | 

Circular  | 

 | 
| 

8 | 

Bore | 

 | 

| 

Engrave  | 

 | 
| 

Trace | 

 | 
| 

Slot | 

 | 

| 

11 | 

2D chamfer  | 

 | 
| 

7 | 

Thread | 

 | 
| 
 | 
 | 
 |

---

# 3D milling with Recontech 1312

Source: https://wiki.aalto.fi/spaces/AF/pages/376114150

# **Welcome  
**

Welcome to the **3D **CNC milling with the **Recontech1312** milling machine at Aalto Fablab. 

1. 
1.

---

# Design/simulation software

Source: https://wiki.aalto.fi/spaces/AF/pages/376115129

## Milling

At Aalto Fab Lab, you can do milling with the following software. 

## 3D Milling with Autodesk Fusion 360 

The following for 3D milling with Autodesk 360: 
- 

## 3D Milling with Vcarve 

This milling software is available on the computer in the CNC room of Aalto Fab lab. 

Currently, there is no tutorial for 3D milling with Vcarve. Please ask staff for help.Â

---

# Fusion 360

Source: https://wiki.aalto.fi/spaces/AF/pages/376114154

## **Welcome to 3D Milling with Autodesk Fusion 360!**

##  Tutorial contents

 The following tutorial is broken down into 3 pages.  
1.  
1. 
1. 

**Learn to set up tools** will help you to set up the tools that are required to simulate the tool-paths and export your file for milling. 

The **Project** pages illustrate various **3D milling strategies** offered by Fusion 360. 

There are approximately 20 3D milling strategies, but this tutorial will only cover approximately 10. 

Some strategies are not even accessible with basic package: 1) *Steep and shallow*; 2) *Deburr*; 3) *Corner* 

## 3D Milling strategies that are NOT covered in tutorials

Autodesk offer further information on their **3D milling strategies** if want to read more: 

[https://help.autodesk.com/view/fusion360/ENU/?guid=MFG-MILLING-OVERVIEW](https://help.autodesk.com/view/fusion360/ENU/?guid=MFG-MILLING-OVERVIEW)

| 
 | 
 | 
 | 
 | 
| 3D Flat | Mill all flat surfaces | Finishing | 

 | 
| Contour | Steep vertical walls | Finishing / Semi-finishing | 

 | 
| Ramp | Steep vertical walls â engages tool all the time | Semi-finishing | 

 | 
| Pencil  | Internal fillets â smaller than or equal to tool | Finishing (clean-up)  | 

 | 
| Horizontal | Flat areas  | Finishing / Semi-finishing | 

 | 
| Spiral  | Round shallow dishes | Finishing  | 

 | 
| Radial | Radial parts  | Finishing | 

 | 
| Morph  | An area between two curves | Finishing | 

 | 
| Flow | Follows a surface's isocurves  | Finishing | 

 |

---

# Learn to set up tools

Source: https://wiki.aalto.fi/spaces/AF/pages/376114808

## Goal

**I want to set up Autodesk Fusion 360, so that I can simulate tool-paths. Solution 1**
1. Download files & install (*simplest way*) 

**Solution 2**
1. Create your own Tool Library in Fusion 360

## Note about solutions

This library is based on the tools currently being stored at Aalto Fab Lab. This may differ from time to time, but you may be able to check the drawer in the CNC room for clarification. Each tool will have a Physical Tool Label, and I have listed this below. If you purchase your own tools, then you can follow the same procedure. 

## Solution 1: Download files and install 

Download the following files.

When simulating tool-paths, these tools DO NOT take the dust shoe into account. Please be aware of this, because there may be collisions otherwise.

Please ask about milling without the dust shoe. However, without the dust shoe, there is no dust extraction during milling. 

In Fusion **Manufacture** workspace, we need to set up custom tools. Open the **Tool Library**. 

'

Find **Local** Library, right-click, and **Import libraries**. 

**IMPORTANT NOTE**

When you click tools in the library and see the **Cutting data** tab, you probably want to set the following: 
1. **Spindle speed**
1. **Feed per tooth  **
1. **Plunge rate Spindle speed** can typically be set to 16,000 rpm , depending on your material. 

**Feed per tooth** will be based on tool size and material type (see table below: *Guide Value for milling parameters*). 

**Plunge rate** will usually be one quarter of the **Cutting feedrate.** Fusion 360 will calculate automatically, but may want to check it and manually set it.  

By default, the files you download are all set for **Soft wood. **

## Solution 2: Create you own Tool Library in Fusion 360

In Fusion **Manufacture** workspace, we need to set up custom tools. Open the **Tool Library**. 

'

Here, you can see that I have set up **three **of my own **libraries** for 2D milling and 3D milling. 

You need to copy and paste from the **Fusion Library** into a **Local **Library. 

Read on. 

When you click on the tools, you will be presented with a number of tabs, where you can enter the specification for each tool.

This rest of this page provides all the information you need. Here is an example of what it looks like. 

**IMPORTANT NOTE 1 !Please be careful to enter all the tool information correctly. It is very important for simulation and milling. If it is wrong, it could lead to tool collisions, broken parts, and danger. **

Here is an example simulation.

**IMPORTANT NOTE 2**

When you click tools in the library and see the **Cutting data** tab, you need to set the following: 
1. **Spindle speed**
1. **Feed per tooth  **
1. **Plunge rate Spindle speed** can typically be set to 16,000 rpm , depending on your material. 

**Feed per tooth** will be based on tool and material too (see table: Guide Value for milling parameters). 

**Plunge rate** will usually be one quarter of the **Cutting feedrate.** Fusion 360 will calculate automatically, but may want to check it and manually set it.  

## 2D Milling tools 

| 
 | **3mm**  | **6mm** | 
| **Tool library description ** | Ply | Ply | 
| **Product ID** | 

FSH032.0200.10H20 | FSH062.0600.21 | 
| **Product link** | Sorotec ([link](https://www.sorotec.de/shop/Cutting-Tools/sorotec-tools/2-flute-mills/END-Mill-WOOD/)) | Sorotec ([link](https://www.sorotec.de/shop/Cutting-Tools/sorotec-tools/2-flute-mills/END-Mill-WOOD/)) | 
| 
 | 
 | 
 | 
| **Physical tool label** | None | None | 
| 
 | 
 | 
 | 
| 

**Number of flutes** | 

2 | 

2 | 
| 

**Overall length** | 

50 | 

57 | 
| 

**Length below holder** | 

30 | 

37 | 
| 

**Shoulder length** | 

20 | 

21 | 
| 

**Flute length ** | 

10 | 

21 | 
| 

** ** | 

 | 

 | 
| 

**Stepdown **(*enabled*)  | 

1.5 | 

3 | 
| 

**Stepover **(enabled) | 

1.2 | 

2.4 | 

*I have called this tool 'Ply', because it's primary use is for plywood. You can name it as you like. 

##  3D milling: Square / Flat-end tools 

| 
 | **3mm Flat/Square **(Short)  | **3mm Flat/Square **(Long)  | **6mm Flat/Square ** | **12mm Flat** | 
| **Tool library description ** | 3mm Uni-Flat (S) | 3mm Uni-Flat (L) | 6mm Uni-flat | 12mm Uni-flat | 
| **Product ID** | FS330M2.0300.12 | FS3822.0300XL | - | - | 
| **Product link** | Sorotec ([link](https://www.sorotec.de/shop/Cutting-Tools/sorotec-tools/2-flute-mills/2-flute-uni-pro-1202un/))

 | Sorotec ([link)](https://www.sorotec.de/shop/Cutting-Tools/sorotec-tools/2-flute-mills/2-flute-uni-pro-1202un/)

 | - | - | 
| 
 | 
 | 
 | 
 | 
 | 
| **Physical tool label** | EDP #33064 | EDP #82003 | 0602 | 12005 | 
| 
 | 
 | 
 | 
 | 
 | 
| 

**Number of flutes** | 2 | 

2 | 2 | 2 | 
| 

**Overall length** | 38 | 

75 | 60 | 150 | 
| 

**Length below holder** | 18 | 

55 | 45 | 115 | 
| 

**Shoulder length** | 12 | 

25 | 32 | 76 | 
| 

**Flute length ** | 12 | 

25 | 32 | 76 | 
| 

** ** | 
 | 

 | 
 | 
 | 
| 

**Stepdown **(*enabled*)  | 

1.5 | 

1.5 | 

3 | 

6 | 
| 

**Stepover **(enabled) | 

1.2 | 

1.2 | 

2.4 | 

4.8 | 

## 3D milling: Ball-end tools

| 
 | **3mm Ball **(Short) | **3mm Ball **(Long)  | **6mm Ball** | **12mm Ball** | 
| **Tool library description ** | 3mm Uni-Ball (S) | 3mm Uni-Ball (L)  | 6mm Uni-Ball | 12mm Uni-Ball | 
| **Product ID** | 2201UN.0300.12 | - | - | - | 
| **Product link** | Sorotec ([link](https://www.sorotec.de/shop/Cutting-Tools/sorotec-tools/2-flute-mills/radius-mill-uni-30-2201un/)) | - | - | - | 
| 
 | 
 | 
 | 
 | 
 | 
| **Physical tool label** | EDP #33164 | EDP #82103 | 0603 | - | 
| 
 | 
 | 
 | 
 | 
 | 
| 

**Number of flutes** | 2 | 2 | 2 | 2 | 
| 

**Overall length** | 38 | 75 | 80 | 150 | 
| 

**Length below holder** | 18 | 55 | 65 | 115 | 
| 

**Shoulder length** | 12 | 25 | 52 | 76 | 
| 

**Flute length ** | 12 | 25 | 52 | 76 | 
| 

** ** | 
 | 
 | 
 | 
 | 
| 

**Stepdown **(*enabled*)  | 

1.5 | 

1.5 | 

3 | 

6 | 
| 

**Stepover **(enabled) | 

1.2 | 

1.2 | 

2.4 | 

4.8 |

---

# Project 1

Source: https://wiki.aalto.fi/spaces/AF/pages/376115064

## About project  

 This is the following project that will be milling. I made this design to simply illustrate the different kinds of tool-paths. 

Notably, it contains features such as fillets, chamfers, holes, tapers, and so forth. 

##  3D milling strategies in this tutorial 

| **3D Milling strategy** | **Use in tutorial ** | **Type of strategy** | 

**-** | 
| **2D Face** | Face stock | 
 | 

 | 
| **2D contour** | Holes  | Finishing  | 

 | 
| **3D Pocket clearing** | Clear large quantities of material layer by layer | Roughing | 

 | 
| **3D Adaptive clearing ** | Clear large quantities of material  | Roughing | 

 | 
| **3D Geodesic ** | Tapered face, chamfer edge,   | Finishing | 

 | 
| **3D Blend** | Fillet edge  | Finishing | 

 | 
| **3D Parallel** | Finish top surface | Finishing | 

 | 
| **3D Scallop** | 

Hemi-sphere | Finishing / Rest â Ball-end | 

 | 

## Set up a Manufacturing model

In the **Manufacture** workspace, you need to **Create Manufacturing model. **

When you click inside the **Manufacturing** model from the tree, you need to create a **New Component**. 

Then, when the new component is active, you draw a block around your object, It should represent your stock. It is generally best to have a 25mm boarder. 

This block should be level with the bottom of the model. I have also made it a little bit taller, but this is up to you. 

When done,** Finish edit.** 

## Create a setup

In the Manufacture workspace, create a **New Setup**

## 

When you create the setup, you have three tabs: 
- Stock Point
- Stock 
- Post Process

 

In the **Setup** tab, set the **Stock Point** as the far left corner. 

Then, play around with the **Work Coordinate System** until the XYZ looks like the following. 

In the same tab, choose the **Model** as the design. 

In the **Stock** tab, I choose the block as my **Stock Solid**.  

In the Post Process tab, I set the **WCS Offset** as 1. This sets it up for G54 coordinate system. 

This will produce errors later on if you do not set up as 1.

Hit **OK** to close dialogue box. 

## Tool library & simulation

By now, you should have installed the tools. See the opening page for details, if you have not done so already. 

I will use the tools to simulate the milling. 

**An important note !**

When you create a tool-path, Fusion only takes note of tool sizes, spindle speed, and cutting feed-rate from your library. 

It may not take account of other settings like **Plunge rate**, step over, and step-down. So, you always need to adjust. 

Plunge rate should generally be 1/4 the cutting feedrate; [Step-over](https://www.fictiv.com/wp-content/uploads/2024/10/stepover.webp) normally 40% of tool; Step-down (cut depth) is normally 1/2 of tool diameter. Fusion sometimes adjusts these settings. 

Please remember also that the **Cutting feedrate** or **Feed per toot**h always needs to be based on material too. 

The tool library I made is currently set for **soft wood**. See Sorotec table. 

All settings can be especially checked at the end. 

You can access the simulation from the **ACTIONS** tab, once you create a tool-path. 

Always use simulation to check your tool-paths. 

You can set up the Simulation like follows, if you wish. Please ensure than **Stop on Collision** is especially enabled. 

When you simulate, you should always see something happening. It should not just happen in a flash.  

## Stage 1: Roughing 

There are four strategies I use here. 

| **2D Face** | 

 | 

 | 

Flatten the stock, so that it is flush with the top of the model | 

12mm flat end | 
| **2D contour** | 

 | 

 | Make the holes | 

12mm flat end | 
| **3D Pocket clearing** | 

 | 

 | 

Create the pocket in the center  | 

12mm flat end | 
| **3D Adaptive clearing ** | 

 | 

 | 

Do a rough pass on the rest of the model | 

12mm flat end | 

| **2D Face** | 

 | 

 | 

Flatten the stock, so that it is flush with the top of the model | 

12mm flat end | 

1. Choose **2D face **
1. Select **12mm flat end** 
1. In the **Passes** tab, Enable **Multiple depths** and set **Maximum Stepdown** as **6mm **(half the tool diameter) 
1. Click **Ok**

| **2D contour** | 

 | 

 | Make the holes | 

12mm flat end | 

- Choose 2D face 
- In **Tool**, select 12mm Flat end 
- In **Geometry**, choose the the contour as shown in the image below. 
-  In **Passes**, enable the **Multiple Depths**, and set **Maximum roughing** as 6mm (half the tool diameter) 
- Click **OK**

| **3D Pocket clearing** | 

 | 

 | 

Create the pocket in the center  | 

12mm flat end | 

- Choose **3D pocket clearning**
- In **Tool**, select 12mm Flat end 
- In **Geometry**, set the **Machining Boundary** as **Selection**, and chose the contour shown in the image below. 
- Click **Ok**

- 

| **3D Adaptive clearing ** | 

 | 

 | 

Do a rough pass on the rest of the model | 

12mm flat end | 

- Choose **3D pocket clearning**
- In **Tool**, select 12mm Flat end 
- In **Geometry**, set the **Machining Boundary** as **Bounding box**, and **Additional offset** at 3mm 
-  In **Passes**, set **Maximum roughing** as 6mm and **Fine Stepdown** as 6mm 
- Click **Ok**

With a **Bounding box, **the program doe not mill the entire block of material it simply leaves cuts exactly around your model. 

In this case, I would like to cut the full depth of the model, and a 3mm **Additional offset** works here. 

To check that it is cutting through, in the **Heights** tab, I can temporarily change the **Bottom Height** and **Offset**  to 0mm. 

You can see that a **1mmAdditional Offset** does not give me what I want. So, play around with this value. The tool needs some space to operate effectively.  

I'll leave it at **3mm**, and I'll set the **Bottom Height** and **Offset**  back to 0.5mm. 

The reason to leave it at 0.5mm is because we we the boarder to stay in place when machining. It can be cut by hand after milling. 

## Stage 2: Finishing 

There are four strategies I use here. 

| **3D Geodesic ** | 

 | 

 | 

Create the tapered face, the 6mm concave fillet, and the chamfered edges | 

12mm Ball end | 
| **3D Blend** | 

 | 

 | 

Create the 15mm convex fillet | 

12mm Ball end | 
| **3D Parallel** | 

 | 

 | 

Finish the top surface | 

3mm Ball end | 
| **3D Scallop** | 

 | 

 | 

Finish other areas of the model | 

3mm Ball end | 

| **3D Geodesic ** | 

 | 

 | 

Create the tapered face, the 6mm concave fillet, and the chamfered edges | 

12mm Ball end | 

- Choose **3D Geodesic **
- In **Tool**, select **12mm Ball end **
- In **Geometry**, set the **Drive Surfaces** as shown in the image below
- In **Passes**, set the **Maximum** S**tepover** as **0.2mm**
- Click **Ok**

You can adjust the **Stepover** as you like. The smaller it is, the finer the result in this case.  

| **3D Blend** | 

 | 

 | 

Create the 15mm convex fillet | 

12mm Ball end | 

- Choose **3D Blend**
- In **Tool**, select **12mm Ball end **
- In **Geometry**, I want to first set multiple **Drive Faces** and then set one **Drive Curve** as shown in the images below
- In **Passes**, you can add the **Stepover** if you like. 
- Click **Ok**

 

| **3D Parallel** | 

 | 

 | 

Finish the top surface | 

3mm Ball end | 

- Choose **3D Parallel**
- In **Tool**, select **12mm Ball end **
- In **Geometry**, I want to add **Faces**, so I select the faces as in the image below (blue), and then change the **Action** of that new group to **Avoid Surface**
- In **Passes**, turn on **Add Perpendicular Passes** if you want passes in both directions. Adjust the **Stepover** if you like. 
- Click **Ok**

When you add **Faces**, and create a group, you can always click into that group again later to adjust. 

| **3D Scallop** | 

 | 

 | 

Finish other areas of the model | 

3mm Ball end | 

- Choose **3D Scallop**
- In **Tool**, select **3mm Ball end **
- In **Geometry**, I want to turn on **Rest Machining**
- Click **OkRestmachining **will basically remove any remaining stock that's leftover. 

## Finalizing the Milling

**IMPORTANT! First, check the Cutting feed-rate and Plunge rate of every tool-path is set correctly as per your material!**

It is best to check the milling looks good and that there are no collisions. Again, turn on **Stop on Collision **in the simulation settings. 

## 

You can see the **Machining time** by right-clicking 

All the paths should have a tick beside them. A dotted tick means that it is still calculating. If there is an error, you can right-click on the setup and **Generate** the path. This will regenerate it. 

Please check the simulation. Sorotec tools recommend to ensure the the tool is as short or as long as possible.

We recommend as short as possible. This meets the cut-depth should always be half the tool diameter or less. 

Some tool-paths also have a cut **Direction**. It is better if you can change this to **Conventional**, not **Climb**. 

## Exporting for Milling

 Notably, then, there are several tool-paths with different tools. 

| **3D Milling strategy** | 

**-** | 

**Tool** | 
| **2D Face** | 

 | 

12mm flat | 
| **2D contour** | 

 | 

12mm flat | 
| **3D Pocket clearing** | 

 | 

12mm flat | 
| **3D Adaptive clearing ** | 

 | 

12mm flat | 
| **3D Geodesic ** | 

 | 

12mm ball | 
| **3D Blend** | 

 | 

12mm ball | 
| **3D Parallel** | 

 | 

12mm ball | 
| **3D Scallop** | 

 | 

3mm ball | 

| **2D Face** | 

 | 

12mm flat | 

The first tool-path is optional, especially if your piece is the same height. 

However, in this case, I need to export this path separately, and run it on the machine before I run any other tool-path.

In the **SETUP**, click **Create NC Programme**. 

You can edit the **File name**, if you wish. 

 

 Set **Post** as **Mach3Mill**. 

 

Fusion 360 may ask you to save this profile. Choose your local library, for instance. 

 

Then in the **Operations** tab, simply ensure the **Face** tool-path is enabled before you hit **Post**. That being said, you may Post multiple times, if you are using different tools, for instance. 

So, essentially, you take the Z-height from the top of the material stock first. 

Then, I need to change the Manufacturing Model to be the same height, delete the **2D face**, and regenerate all the tool-paths.  

Note, I have deleted the **2D Face** now.

## 

| **3D Milling strategy** | 

**-** | 

**Tool** | 
| **2D Face** | 

 | 

12mm flat | 
| **2D contour** | 

 | 

12mm flat | 
| **3D Pocket clearing** | 

 | 

12mm flat | 
| **3D Adaptive clearing ** | 

 | 

12mm flat | 

Then, I can export these tool-paths for one file. It's the same process as before. 

In the **SETUP**, click **Create NC Programme**. 

You can edit the **File name**, if you wish. 

 

Then in the **Operations** tab, simply ensure the tool-paths are enabled before you hit **Post**. That being said, you may Post multiple times, if you are using different tools, for instance. 

Notably, I have just ticked the **2D contour**, the **3D pocket**, and the **3D Adaptive**. 

Now, I have a new z-height that I'll be taking, from the flattened surface. 

| **3D Geodesic ** | 

 | 

12mm ball | 
| **3D Blend** | 

 | 

12mm ball | 
| **3D Parallel** | 

 | 

12mm ball | 

Then, I can export these tool-paths, using the same process as told above. 

Note, when I change the tool to a 12mm ball, I need to use the Z calibration again. 

Here, I should be able to place the Z-calibrator on the corner of the box.

| **3D Scallop** | 

 | 

3mm ball | 

These same process apply for this again. 

Take a new z-height again on the machine, when changing out the tool to a 3mm. 

## Load on machine

All files can now be loaded directly into the Mach3Milling software at the CNC room. 

**Load G-code** and search for your **.tap** file. You might need to ensure the the **File Types** is set to All files or it might not show.Â

---

# Project 2

Source: https://wiki.aalto.fi/spaces/AF/pages/376115066

## About Project 

This is the project that will be presented. However, please refer to project 1 for more information on entire process.

This project simply refers to some additional tool-paths, including **3D morphed spiral** and **3D project**. 

## 3D milling strategies included in this tutorial

  

The following are briefly look at in this tutorial. 

| **3D Adaptive clearing ** | Clear large quantities of material  | Roughing | 

 | 

 | 
| **3D Morphed spiral** | Free-from organic surfaces | Semi-finishing | 

 | 

 | 
| **3D Parallel** | - | Finishing | 

 | 

 | 
| **3D Project** | Uses lines  | Text engraving | 

 | 

 | 

| **3D Adaptive clearing ** | 

 | 

 | 

- Choose **3D Adaptive Clearing **
- In **Tool**, select 12mm Flat end 
- In **Geometry**, set the **Machining Boundary** as **Bounding box**, andthe** Additional offset** at **8mm** or more
-  In **Passes**, set **Maximum roughing** as **76mm**, the **Fine Stepdown** as **6mm**, and the Direction as conventional
- Click **Ok**

| **3D Morphed spiral** | 

 | 

 | 

- Choose **3D Morphed spiral**
- In **Tool**, select 12mm Ball End 
- In **Geometry**, set the **Machining Boundary** as **Bounding box**, andthe** Additional offset** at **8mm** or more
-  In **Passes**, set **Stepover** as 4.8mm (40% of tool diameter) 
- Click **Ok**

| **3D Parallel** | 

 | 

 | 

- Choose **3D Parallel**
- In **Tool**, select 6mm Ball End 
-  In **Passes**, set **Stepover** as 0.6mm 
- Click **Ok**

The Stepover here can add a lot of time. Fusion might give you a recommendation for a really good finish, but it may be faster to finish by hand in some cases.

Check the **Machining time** when you right-click on the tool-path. 

| **3D Project** | 

 | 

 | 
- Choose** 3D project **
- In **Tool**, select 3mm flat or ball End 
- In **Geometry**, set the **Curve Selections** as needed. My 'Hello' just floats above so I use that. 
-  In **Passes**, set the **Axial Offset** as** -3. **Enable** Multiple Depths **and set the** Maximum Stepdown **tobe1.5mm (half the tool diameter)
- Click **OkAxial offset** sets the depth of the cut. 

 

  

For more information about setting up and export, see Project 1.Â
