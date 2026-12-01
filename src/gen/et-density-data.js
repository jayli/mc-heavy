// src/gen/et-density-data.js — 【生成物，不要手改】
// 由 `node tools/bake-et-density.mjs` 从 Epic-Terrain（MIT）@ 1.19.2-1.19.4 烘出。
// 内容 = minecraft:overworld/offset 的引用闭包：40 个 DF 节点 + 8 个噪声参数表。
// 指纹 f2db570f1dc454da（check:data 用它抓过期）。
//
// ⚠️ 只含 offset 子树（纯 2D），**不含洞穴/3D 项** —— 那些本仓不迁。
// ⚠️ 缺失引用只有 minecraft:shift_x / minecraft:shift_z（vanilla 域扭曲位移，
//    由 et-terrain.js 用 offset 噪声近似，见该文件注释）。
// Worker 同构层：无 DOM、无 three、无 fetch。

export const ET_DENSITY_FINGERPRINT = 'f2db570f1dc454da';

export const ET_DENSITY = {
 "entry": "minecraft:overworld/offset",
 "dfs": {
  "etn:overworld/c/1": {
   "type": "minecraft:flat_cache",
   "argument": {
    "type": "minecraft:shifted_noise",
    "noise": "minecraft:continentalness",
    "shift_x": "minecraft:shift_x",
    "shift_y": 0,
    "shift_z": "minecraft:shift_z",
    "xz_scale": 0.25,
    "y_scale": 0
   }
  },
  "etn:overworld/c/1a": {
   "type": "minecraft:cache_2d",
   "argument": {
    "type": "minecraft:shifted_noise",
    "noise": "minecraft:continentalness",
    "shift_x": {
     "type": "minecraft:mul",
     "argument1": {
      "type": "minecraft:shifted_noise",
      "noise": "minecraft:ridge1",
      "xz_scale": 0.35,
      "y_scale": 0,
      "shift_x": {
       "type": "minecraft:mul",
       "argument1": {
        "type": "minecraft:noise",
        "noise": "etn:e/c",
        "xz_scale": 0.3,
        "y_scale": 0
       },
       "argument2": 300
      },
      "shift_y": 0,
      "shift_z": {
       "type": "minecraft:mul",
       "argument1": {
        "type": "minecraft:noise",
        "noise": "etn:e/c",
        "xz_scale": 0.3,
        "y_scale": 0
       },
       "argument2": 180
      }
     },
     "argument2": 500
    },
    "shift_y": 0,
    "shift_z": {
     "type": "minecraft:mul",
     "argument1": {
      "type": "minecraft:shifted_noise",
      "noise": "minecraft:ridge1",
      "xz_scale": 0.35,
      "y_scale": 0,
      "shift_x": {
       "type": "minecraft:mul",
       "argument1": "minecraft:shift_x",
       "argument2": 5
      },
      "shift_y": 0,
      "shift_z": {
       "type": "minecraft:mul",
       "argument1": "minecraft:shift_z",
       "argument2": 5
      }
     },
     "argument2": 300
    },
    "xz_scale": 0.25,
    "y_scale": 0
   }
  },
  "etn:overworld/c/2": {
   "type": "minecraft:cache_2d",
   "argument": {
    "type": "minecraft:spline",
    "spline": {
     "coordinate": "etn:overworld/c/1",
     "points": [
      {
       "location": -1.1,
       "derivative": 0,
       "value": -1.2
      },
      {
       "location": -0.2,
       "derivative": 0,
       "value": {
        "coordinate": "etn:overworld/c/1a",
        "points": [
         {
          "location": -1,
          "derivative": 0,
          "value": -1
         },
         {
          "location": 1,
          "derivative": 0,
          "value": 1
         }
        ]
       }
      },
      {
       "location": 0,
       "derivative": 0,
       "value": {
        "coordinate": "etn:overworld/c/1",
        "points": [
         {
          "location": -1,
          "derivative": 0,
          "value": -1
         },
         {
          "location": 1,
          "derivative": 0,
          "value": 1
         }
        ]
       }
      }
     ]
    }
   }
  },
  "etn:overworld/continents": {
   "type": "minecraft:cache_2d",
   "argument": {
    "type": "minecraft:spline",
    "spline": {
     "coordinate": "etn:overworld/c/2",
     "points": [
      {
       "location": -1.2,
       "derivative": 0,
       "value": -1.2
      },
      {
       "location": -1.05,
       "derivative": 0,
       "value": -1
      },
      {
       "location": 1.3,
       "derivative": 0,
       "value": 1
      }
     ]
    }
   }
  },
  "etn:overworld/e/2": {
   "type": "minecraft:cache_2d",
   "argument": {
    "type": "minecraft:clamp",
    "input": {
     "type": "minecraft:mul",
     "argument1": {
      "type": "minecraft:add",
      "argument1": {
       "type": "minecraft:mul",
       "argument1": "etn:overworld/continents",
       "argument2": 1
      },
      "argument2": {
       "type": "minecraft:mul",
       "argument1": {
        "type": "minecraft:abs",
        "argument": "etn:overworld/r/1"
       },
       "argument2": 1
      }
     },
     "argument2": 1
    },
    "min": -0.18,
    "max": 1
   }
  },
  "etn:overworld/e/21": {
   "type": "minecraft:cache_2d",
   "argument": {
    "type": "minecraft:clamp",
    "input": {
     "type": "minecraft:mul",
     "argument1": {
      "type": "minecraft:add",
      "argument1": {
       "type": "minecraft:mul",
       "argument1": "etn:overworld/continents",
       "argument2": 1
      },
      "argument2": {
       "type": "minecraft:mul",
       "argument1": {
        "type": "minecraft:abs",
        "argument": "etn:overworld/r/1"
       },
       "argument2": 1
      }
     },
     "argument2": 1
    },
    "min": -1,
    "max": 1
   }
  },
  "etn:overworld/e/3": {
   "type": "minecraft:mul",
   "argument1": {
    "type": "minecraft:add",
    "argument1": {
     "type": "minecraft:abs",
     "argument": "etn:overworld/r/2"
    },
    "argument2": 0.15
   },
   "argument2": {
    "type": "minecraft:mul",
    "argument1": "etn:overworld/e/2",
    "argument2": 1.5
   }
  },
  "etn:overworld/e/a/1": {
   "type": "minecraft:flat_cache",
   "argument": {
    "type": "minecraft:noise",
    "noise": "etn:e/a",
    "xz_scale": 0.3,
    "y_scale": 0
   }
  },
  "etn:overworld/e/a/1_avg": {
   "type": "minecraft:mul",
   "argument1": {
    "type": "minecraft:add",
    "argument1": "etn:overworld/e/a/1_x",
    "argument2": "etn:overworld/e/a/1_z"
   },
   "argument2": -15
  },
  "etn:overworld/e/a/1_x": {
   "type": "minecraft:abs",
   "argument": {
    "type": "minecraft:add",
    "argument1": {
     "type": "minecraft:shifted_noise",
     "noise": "etn:e/a",
     "xz_scale": 0.3,
     "y_scale": 0,
     "shift_x": 3,
     "shift_y": 0,
     "shift_z": 3
    },
    "argument2": {
     "type": "minecraft:mul",
     "argument1": "etn:overworld/e/a/1",
     "argument2": -1
    }
   }
  },
  "etn:overworld/e/a/1_z": {
   "type": "minecraft:abs",
   "argument": {
    "type": "minecraft:add",
    "argument1": {
     "type": "minecraft:shifted_noise",
     "noise": "etn:e/a",
     "xz_scale": 0.3,
     "y_scale": 0,
     "shift_x": -3,
     "shift_y": 0,
     "shift_z": 3
    },
    "argument2": {
     "type": "minecraft:mul",
     "argument1": "etn:overworld/e/a/1",
     "argument2": -1
    }
   }
  },
  "etn:overworld/e/a/3": {
   "type": "minecraft:cache_2d",
   "argument": {
    "type": "minecraft:mul",
    "argument1": {
     "type": "minecraft:add",
     "argument1": "etn:overworld/e/a/1_avg",
     "argument2": 1
    },
    "argument2": "etn:overworld/e/m"
   }
  },
  "etn:overworld/e/a/a": {
   "type": "minecraft:cache_2d",
   "argument": {
    "type": "minecraft:mul",
    "argument1": {
     "type": "minecraft:add",
     "argument1": {
      "type": "minecraft:add",
      "argument1": "etn:overworld/e/a/3",
      "argument2": -0.6
     },
     "argument2": "etn:overworld/e/m"
    },
    "argument2": 1
   }
  },
  "etn:overworld/e/b/1": {
   "type": "minecraft:flat_cache",
   "argument": {
    "type": "minecraft:noise",
    "noise": "etn:e/b",
    "xz_scale": 0.5,
    "y_scale": 0
   }
  },
  "etn:overworld/e/b/2": {
   "type": "minecraft:add",
   "argument1": {
    "type": "minecraft:mul",
    "argument1": {
     "type": "minecraft:abs",
     "argument": "etn:overworld/e/b/1"
    },
    "argument2": -1.5
   },
   "argument2": 1
  },
  "etn:overworld/e/b/3": {
   "type": "minecraft:cache_2d",
   "argument": {
    "type": "minecraft:mul",
    "argument1": "etn:overworld/e/b/2",
    "argument2": "etn:overworld/e/a/3"
   }
  },
  "etn:overworld/e/b/b": {
   "type": "minecraft:cache_2d",
   "argument": {
    "type": "minecraft:mul",
    "argument1": {
     "type": "minecraft:add",
     "argument1": {
      "type": "minecraft:add",
      "argument1": {
       "type": "minecraft:mul",
       "argument1": "etn:overworld/e/b/3",
       "argument2": 0.8
      },
      "argument2": -0.5
     },
     "argument2": "etn:overworld/e/a/a"
    },
    "argument2": 1
   }
  },
  "etn:overworld/e/c/1": {
   "type": "minecraft:flat_cache",
   "argument": {
    "type": "minecraft:shifted_noise",
    "noise": "etn:e/c",
    "xz_scale": 0.5,
    "y_scale": 0,
    "shift_x": "minecraft:shift_x",
    "shift_y": 0,
    "shift_z": "minecraft:shift_z"
   }
  },
  "etn:overworld/e/c/1_avg": {
   "type": "minecraft:mul",
   "argument1": {
    "type": "minecraft:add",
    "argument1": "etn:overworld/e/c/1_x",
    "argument2": "etn:overworld/e/c/1_z"
   },
   "argument2": -3
  },
  "etn:overworld/e/c/1_x": {
   "type": "minecraft:abs",
   "argument": {
    "type": "minecraft:add",
    "argument1": {
     "type": "minecraft:shifted_noise",
     "noise": "etn:e/c",
     "xz_scale": 0.5,
     "y_scale": 0,
     "shift_x": 3,
     "shift_y": 0,
     "shift_z": 3
    },
    "argument2": {
     "type": "minecraft:mul",
     "argument1": "etn:overworld/e/c/1",
     "argument2": -1
    }
   }
  },
  "etn:overworld/e/c/1_z": {
   "type": "minecraft:abs",
   "argument": {
    "type": "minecraft:add",
    "argument1": {
     "type": "minecraft:shifted_noise",
     "noise": "etn:e/c",
     "xz_scale": 0.5,
     "y_scale": 0,
     "shift_x": -3,
     "shift_y": 0,
     "shift_z": 3
    },
    "argument2": {
     "type": "minecraft:mul",
     "argument1": "etn:overworld/e/c/1",
     "argument2": -1
    }
   }
  },
  "etn:overworld/e/c/3": {
   "type": "minecraft:cache_2d",
   "argument": {
    "type": "minecraft:mul",
    "argument1": {
     "type": "minecraft:mul",
     "argument1": {
      "type": "minecraft:add",
      "argument1": "etn:overworld/e/c/1_avg",
      "argument2": 1
     },
     "argument2": 1.2
    },
    "argument2": "etn:overworld/e/b/3"
   }
  },
  "etn:overworld/e/c/c": {
   "type": "minecraft:cache_2d",
   "argument": {
    "type": "minecraft:mul",
    "argument1": {
     "type": "minecraft:add",
     "argument1": {
      "type": "minecraft:add",
      "argument1": {
       "type": "minecraft:mul",
       "argument1": "etn:overworld/e/c/3",
       "argument2": 0.6
      },
      "argument2": -0.4
     },
     "argument2": "etn:overworld/e/b/b"
    },
    "argument2": 1
   }
  },
  "etn:overworld/e/m": {
   "type": "minecraft:add",
   "argument1": {
    "type": "minecraft:square",
    "argument": {
     "type": "minecraft:abs",
     "argument": "etn:overworld/r/2"
    }
   },
   "argument2": "etn:overworld/e/3"
  },
  "etn:overworld/erosion": {
   "type": "minecraft:cache_2d",
   "argument": {
    "type": "minecraft:mul",
    "argument1": {
     "type": "minecraft:add",
     "argument1": {
      "type": "minecraft:mul",
      "argument1": {
       "type": "minecraft:add",
       "argument1": {
        "type": "minecraft:mul",
        "argument1": "etn:overworld/e/m",
        "argument2": -1
       },
       "argument2": 1.17
      },
      "argument2": {
       "type": "minecraft:add",
       "argument1": "etn:overworld/vegetation",
       "argument2": 1
      }
     },
     "argument2": -1
    },
    "argument2": 0.8
   }
  },
  "etn:overworld/m/e": {
   "type": "minecraft:mul",
   "argument1": {
    "type": "minecraft:add",
    "argument1": {
     "type": "minecraft:mul",
     "argument1": "etn:overworld/erosion",
     "argument2": 0.3
    },
    "argument2": "etn:overworld/e/c/c"
   },
   "argument2": 1
  },
  "etn:overworld/m/em": {
   "type": "minecraft:cache_2d",
   "argument": {
    "type": "minecraft:add",
    "argument1": "etn:overworld/m/e",
    "argument2": "etn:overworld/r/2/3"
   }
  },
  "etn:overworld/m/em1": {
   "type": "minecraft:cache_2d",
   "argument": {
    "type": "minecraft:add",
    "argument1": "etn:overworld/r/1/3",
    "argument2": "etn:overworld/r/2/3"
   }
  },
  "etn:overworld/r/1": {
   "type": "minecraft:cache_2d",
   "argument": {
    "type": "minecraft:noise",
    "noise": "minecraft:ridge",
    "xz_scale": 0.2,
    "y_scale": 0
   }
  },
  "etn:overworld/r/1/1": {
   "type": "minecraft:cache_2d",
   "argument": {
    "type": "minecraft:spline",
    "spline": {
     "coordinate": {
      "type": "minecraft:abs",
      "argument": "etn:overworld/r/1"
     },
     "points": [
      {
       "location": 0.002,
       "derivative": 0,
       "value": -0.3
      },
      {
       "location": 0.03,
       "derivative": 0,
       "value": 0
      }
     ]
    }
   }
  },
  "etn:overworld/r/1/2": {
   "type": "minecraft:add",
   "argument1": "etn:overworld/r/1/1",
   "argument2": {
    "type": "minecraft:add",
    "argument1": {
     "type": "minecraft:mul",
     "argument1": "etn:overworld/continents",
     "argument2": 0.4
    },
    "argument2": {
     "type": "minecraft:mul",
     "argument1": {
      "type": "minecraft:abs",
      "argument": "etn:overworld/r/2"
     },
     "argument2": 0.6
    }
   }
  },
  "etn:overworld/r/1/3": {
   "type": "minecraft:add",
   "argument1": {
    "type": "minecraft:clamp",
    "input": {
     "type": "minecraft:add",
     "argument1": 0,
     "argument2": "etn:overworld/r/1/2"
    },
    "min": -1,
    "max": 0
   },
   "argument2": 0
  },
  "etn:overworld/r/1/3m": {
   "type": "minecraft:spline",
   "spline": {
    "coordinate": "etn:overworld/r/1/1",
    "points": [
     {
      "location": -0.3,
      "derivative": 0,
      "value": {
       "coordinate": "etn:overworld/r/1/3",
       "points": [
        {
         "location": -1,
         "derivative": 0,
         "value": -1
        },
        {
         "location": 0,
         "derivative": 0,
         "value": 0
        }
       ]
      }
     },
     {
      "location": 0,
      "derivative": 0,
      "value": 0
     }
    ]
   }
  },
  "etn:overworld/r/2": {
   "type": "minecraft:cache_2d",
   "argument": {
    "type": "minecraft:noise",
    "noise": "minecraft:ridge1",
    "xz_scale": 0.35,
    "y_scale": 0
   }
  },
  "etn:overworld/r/2/1": {
   "type": "minecraft:cache_2d",
   "argument": {
    "type": "minecraft:spline",
    "spline": {
     "coordinate": {
      "type": "minecraft:abs",
      "argument": "etn:overworld/r/2"
     },
     "points": [
      {
       "location": 0.012,
       "derivative": 0,
       "value": -0.2
      },
      {
       "location": 0.06,
       "derivative": 0,
       "value": 0
      }
     ]
    }
   }
  },
  "etn:overworld/r/2/2": {
   "type": "minecraft:add",
   "argument1": "etn:overworld/r/2/1",
   "argument2": {
    "type": "minecraft:mul",
    "argument1": "etn:overworld/e/21",
    "argument2": 0.3
   }
  },
  "etn:overworld/r/2/3": {
   "type": "minecraft:add",
   "argument1": {
    "type": "minecraft:clamp",
    "input": {
     "type": "minecraft:add",
     "argument1": 0,
     "argument2": "etn:overworld/r/2/2"
    },
    "min": -1,
    "max": -0.04
   },
   "argument2": 0.04
  },
  "etn:overworld/temperature": {
   "type": "minecraft:cache_2d",
   "argument": {
    "type": "minecraft:noise",
    "noise": "minecraft:temperature",
    "xz_scale": 0.15,
    "y_scale": 0
   }
  },
  "etn:overworld/vegetation": {
   "type": "minecraft:cache_2d",
   "argument": {
    "type": "minecraft:add",
    "argument1": {
     "type": "minecraft:mul",
     "argument1": {
      "type": "minecraft:mul",
      "argument1": {
       "type": "minecraft:add",
       "argument1": "etn:overworld/continents",
       "argument2": -1
      },
      "argument2": -1
     },
     "argument2": {
      "type": "minecraft:add",
      "argument1": "etn:overworld/temperature",
      "argument2": 1
     }
    },
    "argument2": -1
   }
  },
  "minecraft:overworld/offset": {
   "type": "minecraft:flat_cache",
   "argument": {
    "type": "minecraft:cache_2d",
    "argument": {
     "type": "minecraft:add",
     "argument1": {
      "type": "minecraft:mul",
      "argument1": {
       "type": "minecraft:blend_offset"
      },
      "argument2": {
       "type": "minecraft:add",
       "argument1": 1,
       "argument2": {
        "type": "minecraft:mul",
        "argument1": -1,
        "argument2": {
         "type": "minecraft:cache_once",
         "argument": {
          "type": "minecraft:blend_alpha"
         }
        }
       }
      }
     },
     "argument2": {
      "type": "minecraft:mul",
      "argument1": {
       "type": "minecraft:add",
       "argument1": -0.5037500262260436,
       "argument2": {
        "type": "minecraft:spline",
        "spline": {
         "coordinate": "etn:overworld/continents",
         "points": [
          {
           "location": -1.2,
           "derivative": 0,
           "value": 0
          },
          {
           "location": -1.1,
           "derivative": 0,
           "value": -0.37
          },
          {
           "location": -1,
           "derivative": 0,
           "value": -0.6
          },
          {
           "location": -0.5,
           "derivative": 0,
           "value": -0.475
          },
          {
           "location": -0.4,
           "derivative": 0,
           "value": -0.4
          },
          {
           "location": -0.2,
           "derivative": 0,
           "value": -0.355
          },
          {
           "location": -0.18,
           "derivative": 0,
           "value": {
            "coordinate": "etn:overworld/m/em1",
            "points": [
             {
              "location": -0.3,
              "derivative": 0,
              "value": -0.355
             },
             {
              "location": -0.05,
              "derivative": 0,
              "value": -0.33
             }
            ]
           }
          },
          {
           "location": 0.3,
           "derivative": 0,
           "value": {
            "coordinate": "etn:overworld/r/1/3m",
            "points": [
             {
              "location": -1,
              "derivative": 0,
              "value": -0.48
             },
             {
              "location": -0.02,
              "derivative": 0,
              "value": -0.365
             },
             {
              "location": 0,
              "derivative": 0,
              "value": {
               "coordinate": "etn:overworld/m/em",
               "points": [
                {
                 "location": -2,
                 "derivative": 0,
                 "value": -0.42
                },
                {
                 "location": 3,
                 "derivative": 0,
                 "value": 2
                }
               ]
              }
             }
            ]
           }
          }
         ]
        }
       }
      },
      "argument2": {
       "type": "minecraft:cache_once",
       "argument": {
        "type": "minecraft:blend_alpha"
       }
      }
     }
    }
   }
  }
 },
 "noises": {
  "etn:e/a": {
   "firstOctave": -8,
   "amplitudes": [
    1,
    0.7,
    0.2
   ]
  },
  "etn:e/b": {
   "amplitudes": [
    1
   ],
   "firstOctave": -7
  },
  "etn:e/c": {
   "amplitudes": [
    1,
    0.7
   ],
   "firstOctave": -6
  },
  "minecraft:continentalness": {
   "amplitudes": [
    1,
    1,
    2,
    2,
    2,
    1,
    1
   ],
   "firstOctave": -11
  },
  "minecraft:offset": {
   "amplitudes": [
    1,
    0.7,
    0.5
   ],
   "firstOctave": -3
  },
  "minecraft:ridge": {
   "firstOctave": -10,
   "amplitudes": [
    1,
    0
   ]
  },
  "minecraft:ridge1": {
   "firstOctave": -9,
   "amplitudes": [
    1,
    0
   ]
  },
  "minecraft:temperature": {
   "amplitudes": [
    1.5,
    0,
    1
   ],
   "firstOctave": -11
  }
 }
};
