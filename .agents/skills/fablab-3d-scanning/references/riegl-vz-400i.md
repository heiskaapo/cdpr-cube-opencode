# RIEGL VZ-400i Laser Scanner

Source: https://wiki.aalto.fi/spaces/AF/pages/216953301

This guide describes how to get from a point cloud captured with the RIEGL VZ-400i Laser Scanner to a textured mesh.

## Software Needed

- RiSCAN Pro
- MeshLab

## Data Acquisition

Follow the RIEGL VZ-400i printed Quick Start Guide to scan. In order to acquire texture data for colored textures, you should use the mounted camera option. Generally the flow looks as follows.
1. Prepare the scanner, mount it on a tripod.
1. Attach the camera and turn on the scanner.
1. Position the scanner in a desirable location and scan.
1. Repeat step 3 to capture the area from 3 or more scan positions.
1. Use the file browser menu to copy files to a USB or SD card media.
1. **WARNING!** The Riegl USB port seems to support older drives (USB 2.0) with external power supply. If the Riegl device ejects your USB disk with a sound effect during file transfer, try to get another drive or use an SD card.
1. **IMPORTANT!** Use the eject media option in the scanner to software-eject the media before disconnecting. Not doing this can cause some of the many files to become corrupt.
1. **IMPORTANT!** Make sure that you test and back up your data. Consult an audio-visual professional who does a lot of video shooting and editing if you are not sure about best practices. They are very experienced with handling and backing up large files very often and fast.
1. **IMPORTANT!** It is your project and it is you who should take care of your files! No one else is to blame if you did not find time to back up your files even though that was your most important project of your life. If the data is important - treat it as such.

At the end of the process you should have a project directory with a name similar to **ProjectName.PROJ**. It should contain all your scan positions with names simlar to **ScanPos001.SCAN**, **ScanPos002.SCAN** and so on. The scanner might create one additional and empty scan position. You can adjust this behavior in the scanner settings.

## Data Validation

The best thing to do right after the scanning session is to transfer the data from the scanner and validate it. It is essential to do this to avoid data loss as the scanner is being used by many people in the university and even one day can be critical. Messages such as "Please do no delete my files, I will be back in a month" will be considered no less as rude to anybody else using the scanner. Please plan a few extra hours on top of the scanning process to do this.

To validate your data after transfer, use the RiSCAN Pro software. It is installed on 3 computers at the Aalto Fablab and it is possible to use it on your own Windows computer with a USB license key that you can borrow. Double-click on the RiSCAN Pro icon on the desktop.

Once the RiSCAN Pro starts up, you will be presented with a startup screen.

Use the Import .PROJ option from the Project Manager menu on the left side to import the scans you made.

You can drag and drop or click on the area with dashed outline to select the .PROJ folder from your media.

Hit **Select** and then the** Create new project...** button in the Import Scanner Project... dialog. Choose a location for the RiSCAN Pro project on the disk. Storing it on the disk of the machine is a good choice as it will make it easier for the RiSCAN software to process it and the whole process is going to be faster. You can change the project name at this point or leave it as is. Hit **Save**.

Then hit the **Continue to One-Touch Processing Wizard...** button.

You will be presented with One-Touch Processing Wizard window. Select the first six tasks up to and including the **Colorize Scans from Photos** task. Then hit **Start**. It will take some time.

Once processing is complete, hit **Close**. You should be able to see your processed scans in the SCANS directory in the Project manager pane on the left side of the screen. Open up SCANS / ScanPos00N  and double-click on the last idem in the list (in this case 220930_122510).Confirm the default settings in the **Select view type...** dialog.

You should be able to see the point cloud of one of your scans in the display area to the right. Use right and middle mouse buttons to navigate.

You can switch to color mode by using the **Switch view type** menu.

You should be able to see a colored point cloud now.

You can try to do the same with the rest of your scan positions to see if they contain the data you expect. You can consider your data validated once you can open and navigate all scan positions of your interest.

## Isolating and Extracting an Object as a Point Cloud

Next step that might be of your interest is to isolate and extract an object from a scan. In this case we will extract the point cloud of a person from the scan and export it as a point cloud. In order to do that you can use the point cloud tools on the top of the display area to edit the point cloud. Use the selection tools to select an area of your interest. Once one of the tools is selected, you still have to press SPACE to toggle between navigation and selection modes.

In the case of Polyline selection, hit SPACE to enter selection mode, click around the object to draw the selection area,

RIGHT-CLICK with your mouse to confirm the selection. Hit SPACE again to toggle back to point cloud navigation mode. You should see the selected points as red.

Use the Copy selection into new polydata menu option to create a new polydata object.

You can find the newly created polydata in the Project manager POLYDATA folder.

You can clean up the point cloud data a bit more or you can leave it to a later step. Use the selection tools to select the vertices you do not need and hit DELETE on the keyboard to delete them. A good practice is to make it as clean as possible.

In order to export the point cloud, RIGHT-CLICK on the polydata object (Polydata001 in this case) and select the **Export** option.

It will open a dialog where you can choose the export location, the name of the file and the type. Set the type to VRML 2.0 (*.wrl).

Hit Save and you will be presented with a VRML export settings dialog. Accept the default settings and hit OK.

Now you are ready to open the point cloud in external software and proceed with mesh generation there.

## Creating a Mesh From Point Cloud with MeshLab

Open MeshLab and go to File / Import Mesh or hit CTRL + I.

Navigate to where your VRML file is located, select it and hit OPEN.

You should be able to see the colorized point cloud in the display area of MeshLab.

You can edit the mesh by using the mesh selection and editing tools. For example, pick the **Select Vertices** tool.

Click the left mouse button and drag along the screen to select points that you want to remove.

Then use the Delete the current set of selected vertices option to delete the selected vertices.

Repeat the selection and deletion operations until you are satisfied with the outcome.
