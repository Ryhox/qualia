;; Rows of 8-bit weights times a vector of floats, with SIMD (16 weights at a time).
;; out[r] = (sum_k w[r][k] * x[k]) * unit * scale[2r] + scale[2r + 1]
;; Built into matvecWasm.ts by web/tools/wasm.mjs (wat2wasm from the wabt package).
(module
  (import "env" "memory" (memory 1 65536))
  (func (export "matvec")
    (param $w i32) (param $x i32) (param $out i32) (param $scale i32)
    (param $rows i32) (param $cols i32) (param $unit f32)
    (local $r i32) (local $k i32) (local $row i32) (local $v v128)
    (local $a v128) (local $b v128) (local $c v128) (local $d v128) (local $lo v128) (local $hi v128)
    (local $sum f32)
    (local.set $row (local.get $w))
    (block $done
      (loop $rows_loop
        (br_if $done (i32.ge_u (local.get $r) (local.get $rows)))
        (local.set $a (f32x4.splat (f32.const 0)))
        (local.set $b (f32x4.splat (f32.const 0)))
        (local.set $c (f32x4.splat (f32.const 0)))
        (local.set $d (f32x4.splat (f32.const 0)))
        (local.set $k (i32.const 0))
        (block $row_done
          (loop $cols_loop
            (br_if $row_done (i32.ge_u (local.get $k) (local.get $cols)))
            (local.set $v (v128.load (i32.add (local.get $row) (local.get $k))))
            (local.set $lo (i16x8.extend_low_i8x16_s (local.get $v)))
            (local.set $hi (i16x8.extend_high_i8x16_s (local.get $v)))
            (local.set $a (f32x4.add (local.get $a) (f32x4.mul
              (f32x4.convert_i32x4_s (i32x4.extend_low_i16x8_s (local.get $lo)))
              (v128.load (i32.add (local.get $x) (i32.shl (local.get $k) (i32.const 2)))))))
            (local.set $b (f32x4.add (local.get $b) (f32x4.mul
              (f32x4.convert_i32x4_s (i32x4.extend_high_i16x8_s (local.get $lo)))
              (v128.load offset=16 (i32.add (local.get $x) (i32.shl (local.get $k) (i32.const 2)))))))
            (local.set $c (f32x4.add (local.get $c) (f32x4.mul
              (f32x4.convert_i32x4_s (i32x4.extend_low_i16x8_s (local.get $hi)))
              (v128.load offset=32 (i32.add (local.get $x) (i32.shl (local.get $k) (i32.const 2)))))))
            (local.set $d (f32x4.add (local.get $d) (f32x4.mul
              (f32x4.convert_i32x4_s (i32x4.extend_high_i16x8_s (local.get $hi)))
              (v128.load offset=48 (i32.add (local.get $x) (i32.shl (local.get $k) (i32.const 2)))))))
            (local.set $k (i32.add (local.get $k) (i32.const 16)))
            (br $cols_loop)))
        (local.set $a (f32x4.add (f32x4.add (local.get $a) (local.get $b)) (f32x4.add (local.get $c) (local.get $d))))
        (local.set $sum (f32.add
          (f32.add (f32x4.extract_lane 0 (local.get $a)) (f32x4.extract_lane 1 (local.get $a)))
          (f32.add (f32x4.extract_lane 2 (local.get $a)) (f32x4.extract_lane 3 (local.get $a)))))
        (f32.store
          (i32.add (local.get $out) (i32.shl (local.get $r) (i32.const 2)))
          (f32.add
            (f32.mul (f32.mul (local.get $sum) (local.get $unit))
              (f32.load (i32.add (local.get $scale) (i32.shl (local.get $r) (i32.const 3)))))
            (f32.load offset=4 (i32.add (local.get $scale) (i32.shl (local.get $r) (i32.const 3))))))
        (local.set $row (i32.add (local.get $row) (local.get $cols)))
        (local.set $r (i32.add (local.get $r) (i32.const 1)))
        (br $rows_loop)))
  )

  ;; The same for four vectors at once (x: four rows of `cols` floats; out: four rows of `rows` floats):
  ;; every weight is loaded and widened once for all four, which is most of the work.
  (func (export "matvec4")
    (param $w i32) (param $x i32) (param $out i32) (param $scale i32)
    (param $rows i32) (param $cols i32) (param $unit f32)
    (local $r i32) (local $k i32) (local $row i32) (local $v v128)
    (local $w0 v128) (local $w1 v128) (local $w2 v128) (local $w3 v128) (local $lo v128) (local $hi v128)
    (local $a0 v128) (local $a1 v128) (local $a2 v128) (local $a3 v128)
    (local $x0 i32) (local $x1 i32) (local $x2 i32) (local $x3 i32) (local $stride i32)
    (local $m f32) (local $b f32) (local $o i32)
    (local.set $stride (i32.shl (local.get $cols) (i32.const 2)))
    (local.set $row (local.get $w))
    (block $done
      (loop $rows_loop
        (br_if $done (i32.ge_u (local.get $r) (local.get $rows)))
        (local.set $a0 (f32x4.splat (f32.const 0)))
        (local.set $a1 (f32x4.splat (f32.const 0)))
        (local.set $a2 (f32x4.splat (f32.const 0)))
        (local.set $a3 (f32x4.splat (f32.const 0)))
        (local.set $k (i32.const 0))
        (block $row_done
          (loop $cols_loop
            (br_if $row_done (i32.ge_u (local.get $k) (local.get $cols)))
            (local.set $v (v128.load (i32.add (local.get $row) (local.get $k))))
            (local.set $lo (i16x8.extend_low_i8x16_s (local.get $v)))
            (local.set $hi (i16x8.extend_high_i8x16_s (local.get $v)))
            (local.set $w0 (f32x4.convert_i32x4_s (i32x4.extend_low_i16x8_s (local.get $lo))))
            (local.set $w1 (f32x4.convert_i32x4_s (i32x4.extend_high_i16x8_s (local.get $lo))))
            (local.set $w2 (f32x4.convert_i32x4_s (i32x4.extend_low_i16x8_s (local.get $hi))))
            (local.set $w3 (f32x4.convert_i32x4_s (i32x4.extend_high_i16x8_s (local.get $hi))))
            (local.set $x0 (i32.add (local.get $x) (i32.shl (local.get $k) (i32.const 2))))
            (local.set $x1 (i32.add (local.get $x0) (local.get $stride)))
            (local.set $x2 (i32.add (local.get $x1) (local.get $stride)))
            (local.set $x3 (i32.add (local.get $x2) (local.get $stride)))
            (local.set $a0 (f32x4.add (local.get $a0) (f32x4.add
              (f32x4.add (f32x4.mul (local.get $w0) (v128.load (local.get $x0))) (f32x4.mul (local.get $w1) (v128.load offset=16 (local.get $x0))))
              (f32x4.add (f32x4.mul (local.get $w2) (v128.load offset=32 (local.get $x0))) (f32x4.mul (local.get $w3) (v128.load offset=48 (local.get $x0)))))))
            (local.set $a1 (f32x4.add (local.get $a1) (f32x4.add
              (f32x4.add (f32x4.mul (local.get $w0) (v128.load (local.get $x1))) (f32x4.mul (local.get $w1) (v128.load offset=16 (local.get $x1))))
              (f32x4.add (f32x4.mul (local.get $w2) (v128.load offset=32 (local.get $x1))) (f32x4.mul (local.get $w3) (v128.load offset=48 (local.get $x1)))))))
            (local.set $a2 (f32x4.add (local.get $a2) (f32x4.add
              (f32x4.add (f32x4.mul (local.get $w0) (v128.load (local.get $x2))) (f32x4.mul (local.get $w1) (v128.load offset=16 (local.get $x2))))
              (f32x4.add (f32x4.mul (local.get $w2) (v128.load offset=32 (local.get $x2))) (f32x4.mul (local.get $w3) (v128.load offset=48 (local.get $x2)))))))
            (local.set $a3 (f32x4.add (local.get $a3) (f32x4.add
              (f32x4.add (f32x4.mul (local.get $w0) (v128.load (local.get $x3))) (f32x4.mul (local.get $w1) (v128.load offset=16 (local.get $x3))))
              (f32x4.add (f32x4.mul (local.get $w2) (v128.load offset=32 (local.get $x3))) (f32x4.mul (local.get $w3) (v128.load offset=48 (local.get $x3)))))))
            (local.set $k (i32.add (local.get $k) (i32.const 16)))
            (br $cols_loop)))
        (local.set $m (f32.mul (local.get $unit) (f32.load (i32.add (local.get $scale) (i32.shl (local.get $r) (i32.const 3))))))
        (local.set $b (f32.load offset=4 (i32.add (local.get $scale) (i32.shl (local.get $r) (i32.const 3)))))
        (local.set $o (i32.add (local.get $out) (i32.shl (local.get $r) (i32.const 2))))
        (f32.store (local.get $o) (f32.add (f32.mul (local.get $m)
          (f32.add (f32.add (f32x4.extract_lane 0 (local.get $a0)) (f32x4.extract_lane 1 (local.get $a0))) (f32.add (f32x4.extract_lane 2 (local.get $a0)) (f32x4.extract_lane 3 (local.get $a0))))) (local.get $b)))
        (local.set $o (i32.add (local.get $o) (i32.shl (local.get $rows) (i32.const 2))))
        (f32.store (local.get $o) (f32.add (f32.mul (local.get $m)
          (f32.add (f32.add (f32x4.extract_lane 0 (local.get $a1)) (f32x4.extract_lane 1 (local.get $a1))) (f32.add (f32x4.extract_lane 2 (local.get $a1)) (f32x4.extract_lane 3 (local.get $a1))))) (local.get $b)))
        (local.set $o (i32.add (local.get $o) (i32.shl (local.get $rows) (i32.const 2))))
        (f32.store (local.get $o) (f32.add (f32.mul (local.get $m)
          (f32.add (f32.add (f32x4.extract_lane 0 (local.get $a2)) (f32x4.extract_lane 1 (local.get $a2))) (f32.add (f32x4.extract_lane 2 (local.get $a2)) (f32x4.extract_lane 3 (local.get $a2))))) (local.get $b)))
        (local.set $o (i32.add (local.get $o) (i32.shl (local.get $rows) (i32.const 2))))
        (f32.store (local.get $o) (f32.add (f32.mul (local.get $m)
          (f32.add (f32.add (f32x4.extract_lane 0 (local.get $a3)) (f32x4.extract_lane 1 (local.get $a3))) (f32.add (f32x4.extract_lane 2 (local.get $a3)) (f32x4.extract_lane 3 (local.get $a3))))) (local.get $b)))
        (local.set $row (i32.add (local.get $row) (local.get $cols)))
        (local.set $r (i32.add (local.get $r) (i32.const 1)))
        (br $rows_loop)))
  )
)
