# 3D Milling with Roland Modela MDX-40

Source: https://wiki.aalto.fi/spaces/AF/pages/168069899

> **INFO:** 

VCarve Pro 12 is now installed on the MDX-40 computer. When running it for the first time, accept the defaults, and click Migrate.

The [Roland Modela MDX-40](https://www.rolanddga.com/en/products/3d/mdx-50-benchtop-cnc-mill) precision milling machine can be used for various CNC milling jobs that fit within its build volume. Precision four-axis machining in plastics and machinable wax for prototyping and mold making.
- Buld volume: 305(X)x305(Y)x105(Z)mm.
- XY-axis: 6 to 3000 mm/min.,
- Z-axis: 6 to 1800 mm/min., 0.002 mm/step, 
- Spindle speed: 4500 to 15000 rpm

## Video Guides

- [PCB milling with Mods](https://youtu.be/dmjhjA_-xRc)

---

# 3D Milling with DeskProto and MDX-40 (4th axis)

Source: https://wiki.aalto.fi/spaces/AF/pages/290292756

This tutorial will teach you how to set up the CNC machine above and combine it with DeskProto to create a figurine like the one shown below. 

# Machine Setup

## Turning on the CNC

For installing the 4th axis it is easiest if you first turn the machine on (front panel, or back of the machine if it is fully turned off).

You can make it easier to remove the current system by moving the table towards you using VPanel motion arrows or using the VIEW button on the front panel of the CNC.

## Placing the rotary axis (ZCL-40)

The first step is to set up the 4th axis onto the machine (you will generally arrive to the machine with the flat spoil board attached). You can find the 4th axis module in the drawer under the table.

 

The flat spoilboard is attached with 4 hex screws in the corners. Remove them and make sure to **not lose them**, as they are very small.

You can then simply place the 4th axis as visible on the next photo and **screw it in**. Place the flat spoilboard into the drawer where you found the 4th axis.

## Connecting the cable

You should now have a well attached 4th axis module with an unconnected serial cable. You need to pass this cable through the back of the machine. There might be a plastic cap blocking the hole. Remove that cap, and carefully try to pass the cable. **The fit is quite tight, but it should pass.**

Once passed through, make sure the **CNC is turned off**. You can then simply plug it into the matching cable socket at the back of the machine, making sure it is well connected.

You now have fully installed the 4th axis module. You can close the lid, turn on the CNC and open VPanel on the laptop. 

## Setting up VPanel for the 4th axis and installing the stock material

The easiest way to set the 4th axis with VPanel is to **follow the instructions in the ZCL-40 instruction manual** (available physically, but you can download here: ). It can be found in the drawer, with supplementary tools for the setup. The manual is annotated for users, as not all the steps are always necessary for the setup of the machine.
- **The "Y-origin detection pin" referenced is currently a broken endmill installed upside down. The broken endmill is conductive and as such can be used as detection pin.
**
- **There is currently no center drill, but the drilling is generally not necessary for materials like foams, wax, soft plastics or wood (if the material is not too long neither).**

Once finished, you should have an installation looking like this.

### GCode Command Set and Coordinate system

**IMPORTANT:** The machine is probably set to **NC Code** format. You will probably need to change that in case you use ProtoDesk, as the standard Roland MDX-40A works with **RML-1**. In VPanel, go into "Setup..." ant there choose **RML-1** and click "OK".

**In the pictures below, you should click on the "Machine Coordinate System" and change it to "User Coordinate System" =>  this allows the origin setting changes to be identifiedRemember to set your X origin as well!! It is automatically set at the base of the rotational axis, but you can change that.**

# Setting up DeskProto and making the GCode

## Base settings for DeskProto

Open Deskproto and chose the right options for the CNC. This screen might not appear if DeskProto has been previously set up on your Aalto account, in which case skip this step. This is also the step where **RML-1** is selected automatically, as it is considered the default for Roland machines.

In this tutorial, we will import everything manually and start a new project, so you can close the startup window that opens up after the first step.

Now we can just double check that the right machine is selected. **Double click on the name of the project**, in this case it was untitled (default for a new project).

The machine selected should be **Roland MDX-40A**. You can also rename your project if you wish.

## Importing the model

We now will start working on the model. Import the STL by using the button indicated in the image bellow. Just select the file that you want to import. In this case we have used the einstein STL (Einstein_Aug_2015.stl) from [this link](https://www.thingiverse.com/thing:966908/files). 

You can have a look at model size information of the model with the information button on the top toolbar.

## Scale, position and rotate the model

Our model is now positioned with the head in the Z-axis. We will want the bust to be in the x-axis instead (the direction of our 4th axis). The model is also much bigger than the stock material we have. These steps will depend a little bit on what item you will machine as well as the size of your stock material. 

**Double click on the "Part" tabCheck âUse rotation axis (XYA paths)â** in the "General"section. This tells DeskProto that we have a rotational 4th axis and sets the necessary coordinate system. 

Now we can scale it and rotate it. We have only a small work area. In this case the statue is standing in the z direction. We however want it to be in the x-axis. As such we give a 90 degree rotation to the statue in the x-axis and z-axis. This will depend on the original orientation of your piece, so if the result is wrong when applied, test different rotation values. We also scale the statue down to have a maximum x length of 30mm (this is variable depending on the piece) and center the geometry. 

To do this, go into the **Transform** tab and set values there.

We now need to set the material stock size. In this case we have a block of approximately 30x35mm. We can make the dimensions a little larger for safety. This will simply lengthen your tool paths, with probably a few passes in the air. This is preferable to the alternative, which would dig out endmill to deep into the material, possibly breaking the bit.

Go to **Material** section. Select **Custom** size for material block. You can then set the boundaries. **In our case in the X direction. we add a -7mm offset**. This is space for a support area we will create in the next section. It also is 7mm because we will use a 6mm ball endmill, and this leaves 1mm of clearance from x=0 point. 

## Adding support

We will now add support/base on the left side of the sculpture. Go to the **Support** tab and select **"One to four custom tabs"**, tick the **"Use lest tab"** and then **click on the "Edit" button**. 

We want to make sure the statue is fully on the base. We want a cylindrical base, so select **Cylinder** in the **Shape **dropdown. Remembering the 7mm offset and the size of the block we set in last section, the values for the base will be as follow (the graphical display helps see the result of our choises):

## Creating the roughing operation

Now we are going to make the operation paths (also called toolpaths). **Double click on âGeometry operationâ**:

We can call the first operation âRoughingâ, and select the 6mm ballnose. We can leave the other setting as they are visible on the picture. These define how rough our first cut will be (**d** represents the diameter of the chosen tool, so the stepsize in our case is a fith of the diameter of the tool). **These settings need to be changed depending on the material chose**. In this case they have been tested on medium hardness wood and soft wood. Foam as well, but these settings are very conservative for foam (such a soft material can be cut much faster). **It is important to always test new materials with different feedrates and spindle speeds to find the optimal settings before doing a final run. **

Now we go to the **Strategy** tab. We are doing a roughing pass, so we don't need anything really fancy, like helical toolpaths (see the finishing section). So here **we just select "Parallel" "Around the A-axis reversed"**. This will do exactly what it sounds like, it will take "layer" paths one by one in a parallel fashion, starting from the +X direction and go to zero along the rotational axis (as opposed to starting from 0 point and going towards the +X direction).

Now we can go to the **Roughing** tab. Here we can **set a custom layer height of 3mm. **This also will depend on the material, the feedrate etc... We set it to half the diameter of the tool bit, but for some material this might be too much (hardwood) and some, too little (foam). 

The skin represents how much material you leave after the roughing process. If nothing is left, then the finishing passes will have nothing to remove. **We chose to leave 1mm of stock and allow ramp motion** (as opposed to plunge moves; this makes it less likely to break the tool):

In the **"Area"** section, we can define where the toolpath should be calculated. **Select "Custom"**. We want this toolpath on the whole sculpture, but don't want to hit the base of the rotational axis **(you can also simply set the X origin a little bit further in VPanel). **By putting 4mm as minimum, we allow for the radius of the endmill + 1mm for safety (same reson we chose 7mm earlier). 

Next we can go to the **"Movement"** section. Here we define the cutters movement. We can leave it in the meander mode (meaning that it uses both climb and conventional milling depending on the optimal path). We can** set the fine movement height to 2mmand tick "Always stay low".** This will just optimise milling time by removing unecessary movement. Then lastly we can change the specialized feedrate options. In this case we have selected** 20% for high chip loads. **These parameters (plunge movement as well) will depend on the material you are milling. High chip loads with a hard material will make it likely that you will break your endmill, so choose the settings with caution. 

This is all the settings we need for roughing. We can apply the changes and click **"OK"**. The only thing left to do is to calculate the toolpaths by clicking the outlined button on the image below!

Once this is done, you can export the NC file with the **Save** button in the top toolbar. It should export a .prn file, which is native to the Roland ecosystem (reason that we need to use the RML-1 explained above).

## Making a waterline and finishing toolpath

We can now continue creating the next toolpaths for finishing the sculpture. This section details the waterline and finishing toolpaths, while the next will go over the detailing process.

### Waterline toolpath

The previous step has left a 1mm skin (extra stock material) onto the whole sculpture. That is fine with most areas, but at the base, the slope is basically vertical. That means that a standard toolpath would remove the skin by digging the full depth in one go, breaking the tip in the process.

To fix this, we will use a waterline toolpath. This is a semi-finishing/finishing toolpath that works best with part walls that are vertical or nearly vertical. As such we will go through setting this toolpath first. The first thing is to add a new geometry operation. Right click on the "Part" in the left panel and then click "Add Geometry Operation". You can call it "Waterline" for example.

Double click it to open the operation prompt. There, you can again set the path overlaps and feedrates. We use diameter/5 so 0.60mm and a feedrate of 20mm/sec. because it's a finishing job, we also use a **3mm ball endmill.**

we can now go to the "**Strategy**" section. There, select **Waterline** and choose a **waterline distance** of 2mm (this can be varied based on how strong your bit is.

Go to the "**Area**" section. We want to only apply the waterline to the flat part of the base, so we need to **set an area from 7mm** (the top of the base) **to 9mm** (arbitrary value, just needs to be enough for the toolpath to do the base).

This is all that needs to be set for the waterline operation. You can now close the prompt with "**OK**" and calculate the toolpath like for the roughing. This might take a while because the waterline operation is quite computationally expensive. The toolpath should look like the picture below.

### Finishing toolpath

The next step is to create the finishing toolpath. This will be done with the same tool as the waterline (3mm ball endmill). This will get the model to its final shape, and might be enough for most applications, but in this tutorial we will go all the way to detailing (next section). You can now **create a new Geometry Operation**, like in the waterline toolpath creation (right click on Part in the left pane) and name it "Finishing". Then double click on that new item to open the prompt. We will use 0.33mm overlap (d/9) with a feedrate of 20 mm/s and spindle speed of 14000 rpm.

Then we go to the **Strategy** section. Here we want to select **Parallel, Around A-axis,** and tick **Helix**. The Helix toolpath allows for a continuous rotation around the axis, with the path taking the shape of a helix as it progresses. However you should see that the Helix button disabled. 

We will now fix this. In general the Help documentation in DeskProto is very good, and so if a feature is blocked or dfficult to understand, the first step is to go check documentation. When you click the Help button, you will open a explanation page. By scolling down a little bit, there is the following explanation: 

By following this, you will be able to then tick the Helix box. To fix the first part, go to **Options>Library of Machines...** at the top of the window. If a prompt opens, just click OK. You should now have a page with all the machine names, **with Roland MDX-40A highlighted**. Click on **Edit...** and then on **Advanced Settings...** You should now be presented with a page where you can tick "**A-values may exceed 360**". **Once this process has been done, it is not generally necessary to do it again in your next** projects.

You can then close all of this and just reopen the **Geometry Operation** page in the left pane. The **Helix** button should still be untickable in the **Strategy** tab. The last step to make it available is to go to the **Movement **tab and choose **Climb** or **Conventional **as a cutting direction. We won't dive here in what it means, so you can google the terms. We are choosing climb cutting because our machine can handle it and generally the finish is a little bit better. Once you have done this, you can go back to **Strategy** tab and select **Helix**. 

Now we can continue the process. Because it is a finishing pass, we can skip the Roughing tab and directly go to **Area**. There, we want to only finish the statue, so we will set a custom area with a **minimum X of 8.5mm** (this is the 7mm + half the diameter of the tool) and a** maximum of 40mm** (instead of 42mm; for not rubbing the tool etc).

That is all for the Finishing pass. You can just click OK, and calculate the toolpaths (you can also make the other toolpaths invisible with the little light bulb next to their name): 

## Detailing toolpath

We will now do the final operation: detailing. This operation is optional, and be skipped. **The toolbit used is really tiny, so any errors will probably break it**.  With the warning out of the way, here we go... We will use the **1mm ball endmill**. Just like for the other toolpaths, we start by creating a new **Geometry Operation** on the left pane. We can name it "Detailing". Double click on this to open the settings for the geometry operation. We want ball endmill of 1mm, overlap of d/9, so 0.11mm, a feedrate of 20mm/s and an rpm of 14000.

The rest of the settings are the same as for the finishing step:
- **Movement:**
  - **Conventional or Climb**

- **Strategy: **
  - **Parallel, **
  - **Around A-axis, **
  - **Helix**

- **Area:**
  - **Custom area**
  - **X min: 8.5mm**
  - **X max: 40mm
**

You can then just **Calculate thetoolpath**. This might take a little longer as it is much more detailed.

Then you can just export all the files (waterline, finish and detail) like for the roughing pass. This will automatically create the files based on which tool they were computed with. In this case there will be three files, one for **roughing (6mm)**, one for **waterline andfinishing (3mm)** and one for **detailing (1mm)**. The milling step is just the same as described in section 2.6, just with the correct tool changes.

## Milling the roughing toolpath

IN CASE OF DOUBT: ALWAYS ASK THE SUPERVISORS IN THE LAB!!

Once we have the NC files, we can start to mill! Open VPanel, and make sure that you have properly set the X origin. As you have noticed in the previous steps (section 2.5), we chose to do the roughing with a 6mm diameter ball endmill. We now need to set this up in the CNC. The tools and collets are all in the drawer under the CNC. You will need to install the tool just like we saw in the introduction. To make the process easier, you should move the table out of the way with VPanel. Once everything is done, you can close the frontcover of the CNC.

**Important:** **You have to be quite careful with the length of your endmill. The 4th axis removes quite a bit of movement space in the Z direction, and as such the stock will be much closer to the spindle. If you leave your endmill too long then the spindle won't be able to clear the material stock, so the programme will simply stop (no error warnings though). However, if your endmill is too short, it might not reach all the way where it needs to go before the spindle crashes into the stock. As such you need to be attentive when you set the length of your endmill and verify that these issues won't happen (this is also in part why we checked the "Always stay low" option earlier).The .prn files from DeskProto behave a little bit weirdly and don't go to origin at the start of the program. As such you need to move the spindle to XY-origin in VPanel before starting.** Now you can click on the **"Cut..."** button in VPanel. Click **Delete All** button to clear all previous jobs and then **Add button** to add your job. Click **Output** button to start the job.

---

# Recycling Milling Wax

Source: https://wiki.aalto.fi/spaces/AF/pages/426487117

We use jewelry wax for milling positive molds for casting negative silicone molds. Chips remain and can be melted and cast in fresh blocks.

To be continued....

Optimal melting temperature: 100-110 deg C. Do not rush the process.

The following is what Claude says.

Jewelry milling wax (hard injection/carving waxes like Ferris File-A-Wax, Matt blue/green/purple, Kerr, Castaldo) remelts in the range of about 90-115 Â°C (195-240 Â°F). The sweet spot for most blocks is around 100-110 Â°C.

Practical notes for re-melting chips:

- Melt slowly in a double boiler / water bath or a temperature-controlled wax pot. Direct heat on a hotplate can scorch the wax and degrade its carving/milling properties (it gets crumbly or brittle).
- Do not go much above ~120 Â°C. Overheating burns off the polymers/plasticizers and changes the color and machinability.
- Stir gently and let it sit at temperature for a while so trapped air bubbles rise out before pouring. Too cold traps bubbles; too hot causes shrinkage cracks and sinkholes in the cooled block.
- Pre-warm your mold (silicone, aluminum, or a cardboard form lined with release) to avoid layered cooling and cracks.
- Brand-specific guidance: Ferris purple File-A-Wax pours best around 104 Â°C (220 Â°F), Matt's blue is similar, and the harder green/turquoise carving waxes tolerate slightly higher.
