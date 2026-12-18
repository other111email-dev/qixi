# KLayout as the second Gerber oracle (D0275): read a KLayout PCB project (free-file mode, made by
# fab-writer.test.ts) that puts KiCad's Gerber of a layer on layer N/0 and Zhinü's on N/1, merge each,
# and print the area of each one not covered by the other, in µm², one line per layer:
#   <layer N> <kicad-only area> <zhinu-only area> <kicad area> <zhinu area>
# Run: klayout -b -r gerber-xor.rb -rd input=<project.pcb> -rd output=<out.txt>
ly = RBA::Layout::new
ly.read($input)
top = ly.top_cell
by = {}
ly.layer_indexes.each do |li|
  info = ly.get_info(li)
  by[info.layer] ||= {}
  by[info.layer][info.datatype] = RBA::Region::new(top.begin_shapes_rec(li)).merged
end
dbu = ly.dbu
File.open($output, "w") do |f|
  by.keys.sort.each do |n|
    k = by[n][0] || RBA::Region::new
    z = by[n][1] || RBA::Region::new
    a2 = dbu * dbu
    f.puts "#{n} #{((k - z).area * a2).round(3)} #{((z - k).area * a2).round(3)} #{(k.area * a2).round(3)} #{(z.area * a2).round(3)}"
  end
end
