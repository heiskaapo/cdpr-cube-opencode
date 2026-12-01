open_gerber "C:/Users/aapoh/Desktop/cdpr-cube-opencode/pcb/bungard_cam/gerbers/rs274x/cdpr_driver_board_coppercam-B_Cu.gbl" -outname b_cu
open_gerber "C:/Users/aapoh/Desktop/cdpr-cube-opencode/pcb/bungard_cam/gerbers/rs274x/cdpr_driver_board_coppercam-Edge_Cuts.gm1" -outname outline
open_excellon "C:/Users/aapoh/Desktop/cdpr-cube-opencode/pcb/bungard_cam/gerbers/cdpr_driver_board_coppercam.drl" -outname drills

isolate b_cu -dia 0.2 -passes 3 -overlap 0.5 -combine 1 -outname b_cu_iso
cncjob b_cu_iso -z_cut -0.1 -z_move 2.0 -feedrate 750 -tooldia 0.2 -spindlespeed 63000 -outname b_cu_cnc
write_gcode b_cu_cnc "C:/Users/aapoh/Desktop/cdpr-cube-opencode/pcb/bungard_cam/flatcam/flatcam_T1_isolation.nc"

isolate outline -dia 0.8 -passes 1 -outname outline_iso
exteriors outline_iso -outname outline_ext
cncjob outline_ext -z_cut -1.8 -z_move 2.0 -feedrate 400 -tooldia 0.8 -spindlespeed 63000 -outname outline_cnc
write_gcode outline_cnc "C:/Users/aapoh/Desktop/cdpr-cube-opencode/pcb/bungard_cam/flatcam/flatcam_T4_outline.nc"

drillcncjob drills -drillz -1.8 -travelz 2.0 -feedrate 400 -tools all -spindlespeed 63000 -outname drills_cnc
write_gcode drills_cnc "C:/Users/aapoh/Desktop/cdpr-cube-opencode/pcb/bungard_cam/flatcam/flatcam_T4_drills.nc"
