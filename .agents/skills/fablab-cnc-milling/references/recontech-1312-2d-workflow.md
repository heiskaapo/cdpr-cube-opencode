# Step 1: Design preparation

Source: https://wiki.aalto.fi/spaces/AF/pages/362913822

 

**I have a drawing, an .svg file. How do I now prepare my design for machining with Vcarve? Solution**
1. Calculate feed-rate 
1. Prepare the tool-paths (including dog-bones, tool settings, tabs, and simulation) 
1. Save for machining  

Details below. 

## **Calculate the feed-rate**

### Feed-rate? What is that? 

The feed-rate determines how quickly you feed the tool into your material while machining.

If it is too high (or too low), it may break tools, damage work pieces, or cause injury. So, for your own health and safety (and those in the Fab lab), please calculate and ensure that this rate is correct. 

**Important ! For every new material and tool used, there will be a different feed-rate.**

### How to calculate it? 

Calculate the feed-rate using the following equation: 

Forumla

**Feedrate (mm/sec)** **= Revolutions per minute (RPM)  Ã Number of Flutes(N) Ã Tooth feed (F) 
**

Example

**1920mm/min = 16,000(RPM) Ã 2(N)  x 0.060(F)**

*You will need to input calculation into your tool settings later on. This will soon be explained further. 

### Parameters explained

| 
 | 
 | 
| **Revolutions per minute (RPM) ** | The maximum machining speed for the Recontech 1312 can be found in the table [here](https://www.cnc.fi/recontech-1312.html) (20,000 rpm). However, for safety, we recommend **16,000 revolutions** per minute (RPM).  | 
| **Number of Flutes (N) ** | The tools for machining often have different number of flutes, but Fablab is typically stocking 2-flute tools. If you are unsure, please ask. | 
| **Tooth feed (F)** | 

Refer to the Calculations table within [this document](https://www.sorotec.de/webshop/Datenblaetter/fraeser/schnittwerte_en.pdf), the table below, or the printed document near the computer station. This table is used, because Aalto Fablab uses Sorotec tools. Use the table to find the tooth feed (sometime called chip-load).  Ask, if unsure. 

IMPORTANT: As mentioned, this does not mean that you are allows to machine metal on this machine.  | 

## **Prepare the tool-paths **(including dog-bones, tabs, and simulation) 

### Set-up in Vcarve

For this tutorial, we will use **`Vcarve`**. It is preinstalled on the computer inside the CNC room at Aalto Fab Lab. 

Once open, you can do the following: 
1. Go to **File** and **open** a scalable vector graphic (.svg) file. This is the most common file type used here, but there are other types. 
1. Create a '**single sided**' job type. 
1. Enter the dimensions of the** job size**. This will define the machining area. 
1. Select **Z Zero position. **You can choose **Material surface** or **Machine bed**. Later on, I will be calibrating the Z zero position or Z height from the top my plywood later, so I will choose **Material surface**. See Step 3 for more details
1. Decide to leave the default **XY Datum position** as the south-west corner or bottom left. This defines the origin point for the machining operation, and is usually identified by a small red square on the corner of the sheet/page. 
1. Hit **OK**

WARNING!

Note: You may have duplicate lines that overlap so you should delete them.

In Vcarve, highlight all of your lines and go the the **Edit** menu. There is an option to **select all open vectors**. You can then just delete them as necessary. 

### Draw with Vcarve 

This is not a vector drawing tutorial. 

However, be aware that Vcarve offers a variety of drawing tools. 

For example, you can 'weld' and 'subtract' shapes.

**Why and how to add dog-bones or t-bones? **

The tool bit that is used for milling is round. Therefore, if you have corners on the inside, then you may want to add a dog-bone or t-bone. This will ensure that you get the sharp corners you want. 

See Google image reference [here](https://www.google.com/search?q=dog+bones+fillets+cnc&tbm=isch&ved=2ahUKEwiZzszb_NH4AhXRs4sKHbaHCSEQ2-cCegQIABAA&oq=dog+bones+fillets+cnc&gs_lcp=CgNpbWcQAzoECCMQJ1C2CFi2CGDKCmgAcAB4AIABPIgBa5IBATKYAQCgAQGqAQtnd3Mtd2l6LWltZ8ABAQ&sclient=img&ei=Oem7YtnNBNHnrgS2j6aIAg&bih=765&biw=1422#imgrc=tc2nGwHmrn28TM).

Select **Fillets** and enter the **Fillet/Tool radius**. For example, for a 6mm tool, you will probably want a 3mm radius. 

Then, add **Dog-bone fillet** or **T-bone** fillet as you see necessary.

### Nest with Vcarve

In the tool palette, there is also the option to "**Nest parts**" in Vcarve.

This can help to optimize the layout of your parts, for example, when you preview.

If you also enter the **Tool diameter**, you can decide how much extra **Clearance** you want between parts. **25mm** is generally safe. 

In addition, you can add a **Border gap** distance, which creates a kind of margin around your parts. **25mm** is generally safe. 

### Create toolpaths with Vcarve

**The tool-path toolbar is located on the top right. Open and pin it! Below, I go through the settings.  
Types of tool-path**

There are two types of tool-path covered in this tutorial. First select your lines and then select the tool-path you want. 

| **Type** | **What it does** | **Line** | **Fixturing / Holding** | 
| **2D Profile tool-path** | Machines the outline | Can cut ON the line, OUTSIDE the line, or INSIDE the line | Always need to add tabs to hold work-piece (highly recommended) | 
| **2D Pocket tool-path** | Machines a recess/pocket | Cuts INSIDE the line by default | No tabs necessary  | 

**Depth settings**

Set your depths. 

| **Start depth** | 0 | Normally 0. Based on your Z height.  | 
| **Cut depth** | Set based on 2D profile or 2D pocket tool-path | For contour, you want to mill into a spoil board, so it is usually set thicker than your material thickness. For example, if you are cutting 18mm plywood, you may wish to set this at something like 18.5mm. For pocket, set at any value less than your material thickness.  | 

**Tool librarySelect** or **Edit** the **Tool** that you will be using. This opens a dialogue box and library of tools. 

| **Setting** | **Specification** | **What it means** | 
| **Diameter** | (e.g., 3mm, 6mm, etc)  | *_* | 
| **Pass depth** | Half the width of the tool diameter (e.g., 6mm tool will have 3mm pass depth)  | 

*How much material is removed on each pass*

 | 
| **Step-over** | Usually 40% of the tool diameter | *Relevant for pocket tool-paths. Helps to ensure there is no un-machined areas. * | 
| **Spindle speed** | 16,000(RPM)  | *Based on Recontech specification and Aalto Fab Lab tools* | 
| **Feed-rate** | Based on calculation (See first step on this page) | *The speed of your machining process* | 
| **Plunge rate** | 1/4 or 1/5 of spindle speed  | *How fast it will dive into the material* | 

In the main settings of your tool-path, you have the option to change the number of passes, but the default is typically fine. 

**Clearing operations **

Please set it to **Conventional**, not **Climb. **

For pockets, you may also chose between **Offset** or **Raster. **It simply changes the way clearing is done. This is up to you. 

**All contour tool-paths need tabs**

It's crucial that you **Add tabs to toolpath** to your **2D profile toolpath**  to ensure that your work doesn't come loose during the cutting operation.

Tabs with **3mm thickness and 7mm width** and usually sufficient. **Add tabs** either manually or automatically.  

**Calculate & Preview tool-paths**

Once you have the settings all filled in, **Calculate** your tool-path. 

WARNING!

The software will give a warning, if your **cut depth** is slightly thicker that your **material thickness. **This is **OK**, IF you know that you are milling into a spoil board and not the rubber bed of the CNC. 

There is also a **3D view** in the top bar. Here, you can check if everything looks good or not. 

## **Save for machining**

From the right menu, you can **Save tool-paths**. If you have multiple operations with multiple tools, you may want to save toolpaths to separate file. Here, you can 'check' or 'uncheck' which toolpaths. When exporting from Vcarve, please ensure that the "Post processor" is "Mach2/3 Arcs (mm)(*.txt). Do not check "Output directly to machine". 

Save your toolpaths when you're ready. 

## **Hurray! **

  Your design should now be ready for machining!

***Next steps in 2D Milling with Recontech 1312***
1. 
1. 
1. 
1. 
1. 
1. 
1.

---

# Step 2: Basic machine set-up

Source: https://wiki.aalto.fi/spaces/AF/pages/362913826

***My tool-paths are ready. How to get the machine ready for basic operation?*
Solution**
1. Prepare the bed 
1. Fixture your material 
1. Start the machine  

Details below. 

## **Prepare the bed  
**

1. Unplug the vacuum holes youâd like and set the rubber strips underneath your machining area
1. Place your sacrificial layer* ('breathable' MDF) into position and remove any unwanted dust from the sacrificial layer with the air compressor located on the wall
1. Open the valve (s) you need
1. On the machine controller, and with your material in place, turn on the vacuum to check that you are getting adequate suction.  

It's important that your material extends beyond the rubber position so that you get adequate suction and that air is not able to escape. You can check that the pressure gauge is 'in the green' zone. 

*We use a sacrificial layer to protect the machine bed during cutting operations. It's typical that we need to cut slight below (~0.25mm) the bottom of the material to get a clean cut. 

## **Fixture your material  
**

The vacuum bed is one method of fixturing, however your material needs to be perfectly flat for best results. You need to watch out for warped materials which may impact how your material cuts out. 

For that reason, consider additional methods: 
1. **Screws/nails**: with a thick sacrificial, you can attach screws to the edge, for example
1. **Clamps**: In the small locker there are clamps you can use - they attach to the rails (see image below)
1. **Composite nail gun: **There is one in the Fab lab. This method can be very effective. 
1. **Glue/tape**
1. **Weights**
1. **Encapsulation **(~using surrounding pieces)

In most cases, please be careful that the fixturing method is not going to interfere with the cutting path which can damage the tool and cause harm.

## **Start the machine  
**

1. Rotate the main switch to the "`ON"` position
1. Press "`Power ON"` button & wait for 15 seconds for it to power on  

Open `Mach3` CNC software on the machine controller's desktop computer.

Then, ensure to do the following: 

Hit "`RESET`" (1), "`ENABLE SOFT LIMITS`" (2), and "`REF ALL HOME (3)`"

"Enable soft limits" should have a 'highlighted' box surrounding it. When "Ref all home" is set, the CNC will begin to move to its origin position (0,0) so please be careful to stay out of the way.   

When the machine has stopped, you may now also move the machine with the arrow keys. 

Move in **x **axis: `up/down` arrow key 

Move in **y** axis : `left/right` arrow key

Move in **z **axis: `page up/down` key

## **Hurray! **

  The machine is now considered to be operational!

***Next steps in 2D Milling with Recontech 1312***
1. 
1. 
1. 
1. 
1. **Step 3: Design & machining**
1. 
1.

---

# Step 3: Machining your design

Source: https://wiki.aalto.fi/spaces/AF/pages/362913829

**The machine is turned on and fully operational. How do I get it ready for launch? 
Solution**
1. Load the tools 
1. Calibrate the XYZ 
1. Prepare for launch!  

Details below. 

## **Loads the tools **

In the small locker just inside the door of the room, there is tools for you to use.
1. Un-attach the **dust shoe** with the two locking screws (hold it so it doesn't fall) and reattach it after swivelling around the toolholder (so it's not in your way)
1. Place the **cushion** directly under the toolholder (This is to protect the tool incase it falls)
1. Unscrew the nut from the toolholder, **snap** in the **collet** diameter for the milling bit you want to use (**3**, 4, **6**, 8, or 12), and lightly screw it back into the **toolholder**
1. Insert your milling bit into the collect about a finger's width (2cm), and with the key wrench (*it inserts from bottom of the toolholder*) and the spanner (*it grabs the top of the shaft*), tighten the bit in the toolholder until it's feels stiff and you can't tighten much further 
1. Remove the cushion out of your way

The top drawer contains : 
- A 3mm collet and 6mm collet 
- Hand-tools for tightening 

The second drawer contains tools: 

This is the tool we that is used for plywood sheet (i.e., a 6mm one). Please take note of its shape. 

These are the exact model numbers if you are interested. 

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

**Information that is no longer relevant as of 2025**

Please be aware that there are different types of tools available. In most cases you will use an "upcut" or "downcut", or both. It's good if you start with a downcut tool and finish with an upcut tool since the it will give you the best finish on both sides of the material. For more information about how they work, see [this video](https://www.youtube.com/watch?v=Zxfg81c1Y3s). 

In 2025, Aalto Fab lab simplified the tool selection. Upcut and downcut tools are no longer in use, and you can machining using just one tool. 

## **Calibrate the XYZ**

1. Place the z axis calibrator (located at the side of the machine) on top of the material, next to where you'll be machining
1. Use the lever on the bottom-front of the CNC to open the valve of the bed you want to use (1 or 2) and press the vacuum activation button on the machine controller
1. Check the press gauge to see that its between 0.05 -0.08 MPa (the green area) and that your layer is now stiff
1. Move the machining bit directly over the head of the z axis calibrator (~50mm above) and press the "Probe the Z axis" button, and wait for it to calibrate (the bit touches its top and returns) - the z axis is now calibrated and ready. 
1. Deactivate the vacuum pump on the machine controller
1. Move the toolhead into the XY position you want to set and this time, you need to press the X and Y button positions within the Mach3 software

In this below image I'm using the "machine bed" (sacrificial layer) as the z-point however it's likely that you'll be doing the calibration from the material surface if you've set up your software that way. 

## **Prepare for launch**

1. Un-attach and swivel the dust shoe back into position so that it now covers the tool (please mind that you do not the tool bit)
1. Load your material where it should go and then use the button on the machine controller to activate the vacuum and check its suction is working well
1. Go outside of the room and close the door
1. Load your G-code into the laptop outside the CNC room and view your tool-paths in the display before running
1. Press the green button on the wall the start CNC job

**Import to Mach3 software**

Using file and open, open your TXT file. Your design should show up in the right hand side and you can use the left-and-right buttons of the mouse to check it's position. I recommend that you also use the keyboard arrows to see where the toolhead is relative to the origin which you've set (more on this later). 

Your g-code will show up on the left. 

## **Hurray! **

  Your job should be ready for machining now! Always stay by the CNC during its operation.

***Next steps in 2D Milling with Recontech 1312***
1. 
1. 
1. 
1. 
1. 
1. 
1.

---

# Step 4: Finishing steps

Source: https://wiki.aalto.fi/spaces/AF/pages/362913831

**My machining job has finished! How do I finish up and leave the Fablab?       
Solution**
1. Clean up
1. Remove tabs  

Details below. 

## **Clean up**

It's your responsibility to leave the room as you would expect to find it. 
1. When the light is green again, wait for a bit for spindle to stop spinning before reentering
1. Deactivate the vacuum from the machine controller
1. Move tool into a comfortable position with the keyboard
1. Vacuum up any chips/dust when removing your workpiece
1. Place the cushion under the tool
1. Use the spanner and key to loosen the tool, and 'push' the collet from the nut
1. Place all tools and bits back where you got them
1. Reset the rubbers
1. Use the Power Off on the machine controller & wait for a few seconds until it's small display is blank
1. Rotate the main switch to an OFF position

## **Remove tabsThere are a few options to remove tabs, which can be done in the small workshop next the the CNC room. 
**
1. Hammer and chisel
1. Electric Jigsaw 
1. Electric oscillating multi-tool (See [example](https://smallboatsmonthly.com/wp-content/uploads/2019/01/MultiTool7824web.jpg) on Google) 
1. Router with a [flush trim bit](https://www.google.com/search?q=flush+trim+bit&sxsrf=ALiCzsZQyVhBx3HXJqJFgBCwszYswXR86g:1656487422787&source=lnms&tbm=isch&sa=X&ved=2ahUKEwiqyaPDkNL4AhVBgosKHTSUD-cQ_AUoAXoECAEQAw&biw=1422&bih=765&dpr=1.8#imgrc=9JyWs1TyYU9WkM)

Please also be aware that there may be some discrepancy in the accuracy which will depend on how you set up the machine and also the machine resolution itself.  

## **Hurray! **

  You are now ready to leave Aalto Fablab with your machined part. 

## Congratulations! You've read all the steps on 2D Milling with Recontech 1312

1. 
1. 
1. 
1. 
1. 
1. 
1.

---

# FreeCAD Sample Project for 2.5D Milling

Source: https://wiki.aalto.fi/spaces/AF/pages/426486856

Here you can find a sample project of a stool made in FreeCAD. Design is made as parametric and visually inspectable 3D model. Side projections of it are exported as drawings in SVG format. InkScape is used to clean them up so you don't have extra shapes and all of them are closed. Then V-Carve is used to set up the toolpath.

You can find sample file here (click to download):
