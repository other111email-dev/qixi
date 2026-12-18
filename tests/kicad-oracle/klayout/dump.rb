# KLayout oracle (D0249): read a GDS file and print what KLayout sees, one line per shape and instance,
# in database units with y up (GDS coordinates). Run headless:
#   klayout -b -r dump.rb -rd input=in.gds -rd output=out.txt [-rd regds=klayout-written.gds]
# Uses only KLayout's documented Ruby API (RBA::Layout, Cell, Shape, Instance); KLayout is GPL and only
# run as a separate program (D0237 §3).
# Whole numbers without ".0", so the listing matches Zhinü's (JavaScript prints 90, not 90.0).
def fmt(v)
  r = v.round
  (v - r).abs < 1e-9 ? r.to_s : v.round(6).to_s
end

ly = RBA::Layout.new
ly.read($input)
lines = []
lines << "dbu #{fmt(ly.dbu * 1000)}"
ly.each_cell do |cell|
  lines << "cell #{cell.name}"
  ly.layer_indexes.each do |li|
    info = ly.get_info(li)
    tag = "#{info.layer}/#{info.datatype}"
    cell.shapes(li).each do |s|
      if s.is_text?
        t = s.text
        lines << "  T #{cell.name} #{tag} #{t.string} #{t.x} #{t.y}"
      elsif s.is_path?
        p = s.path
        pts = []
        p.each_point { |q| pts << "#{q.x},#{q.y}" }
        lines << "  W #{cell.name} #{tag} #{p.width} #{p.is_round? ? 'round' : (p.bgn_ext == 0 ? 'flat' : 'extended')} #{pts.join(' ')}"
      else
        poly = s.polygon
        next if poly.nil?
        b = poly.bbox
        n = 0
        poly.each_point_hull { |_q| n += 1 }
        area2 = poly.respond_to?(:area2) ? poly.area2 : (poly.area * 2).round
        lines << "  P #{cell.name} #{tag} #{b.left},#{b.bottom},#{b.right},#{b.top} #{n} #{area2}"
      end
    end
  end
  # Arrays as the sorted list of element origins: KLayout normalises an array with one row or one column
  # (which vector is "a", and its direction when writing), so the vectors themselves are not comparable;
  # the placed elements are.
  cell.each_inst do |inst|
    t = inst.cplx_trans
    na = inst.is_regular_array? ? inst.na : 1
    nb = inst.is_regular_array? ? inst.nb : 1
    at = []
    na.times do |i|
      nb.times do |j|
        x = t.disp.x.round + (inst.is_regular_array? ? i * inst.a.x + j * inst.b.x : 0)
        y = t.disp.y.round + (inst.is_regular_array? ? i * inst.a.y + j * inst.b.y : 0)
        at << [x, y]
      end
    end
    pos = at.sort.map { |q| "#{q[0]},#{q[1]}" }.join(" ")
    lines << "  I #{cell.name} #{inst.cell.name} #{fmt(t.angle)} #{t.is_mirror? ? 1 : 0} #{fmt(t.mag)} #{pos}"
  end
end
File.open($output, "w") { |f| f.puts(lines) }
ly.write($regds) if defined?($regds) && $regds && !$regds.empty?
