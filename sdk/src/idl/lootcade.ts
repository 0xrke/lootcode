/**
 * Program IDL in camelCase format in order to be used in JS/TS.
 *
 * Note that this is only a type helper and is not the actual IDL. The original
 * IDL can be found at `target/idl/lootcade.json`.
 */
export type Lootcade = {
  "address": "Loot8T8uiLtiL1CbafcKR1moWt85EnmFea5CWu9RyuQ",
  "metadata": {
    "name": "lootcade",
    "version": "0.1.0",
    "spec": "0.1.0",
    "description": "Lootcade: on-chain gacha / claw machines with MagicBlock Ephemeral Rollups + VRF"
  },
  "instructions": [
    {
      "name": "addPrize",
      "discriminator": [
        72,
        182,
        203,
        140,
        3,
        163,
        192,
        98
      ],
      "accounts": [
        {
          "name": "creator",
          "signer": true,
          "relations": [
            "machine"
          ]
        },
        {
          "name": "machine",
          "writable": true
        }
      ],
      "args": [
        {
          "name": "args",
          "type": {
            "defined": {
              "name": "prizeArgs"
            }
          }
        }
      ]
    },
    {
      "name": "buy",
      "discriminator": [
        102,
        6,
        61,
        18,
        1,
        218,
        235,
        234
      ],
      "accounts": [
        {
          "name": "player",
          "writable": true,
          "signer": true
        },
        {
          "name": "machine",
          "writable": true
        },
        {
          "name": "vault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "machine"
              }
            ]
          }
        },
        {
          "name": "session",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  115,
                  101,
                  115,
                  115,
                  105,
                  111,
                  110
                ]
              },
              {
                "kind": "account",
                "path": "machine"
              },
              {
                "kind": "account",
                "path": "player"
              },
              {
                "kind": "arg",
                "path": "nonce"
              }
            ]
          }
        },
        {
          "name": "paymentMint",
          "optional": true
        },
        {
          "name": "playerTokenAccount",
          "writable": true,
          "optional": true
        },
        {
          "name": "vaultTokenAccount",
          "writable": true,
          "optional": true
        },
        {
          "name": "tokenProgram",
          "optional": true,
          "address": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        },
        {
          "name": "machineState",
          "docs": [
            "once end_machine brought it back to L1 (owner = this program) a sold-out machine refuses",
            "new purchases."
          ],
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  115,
                  116,
                  97,
                  116,
                  101
                ]
              },
              {
                "kind": "account",
                "path": "machine"
              }
            ]
          }
        }
      ],
      "args": [
        {
          "name": "nonce",
          "type": "u64"
        },
        {
          "name": "credits",
          "type": "u8"
        },
        {
          "name": "pullAuthority",
          "type": "pubkey"
        }
      ]
    },
    {
      "name": "claimPrize",
      "discriminator": [
        157,
        233,
        139,
        121,
        246,
        62,
        234,
        235
      ],
      "accounts": [
        {
          "name": "signer",
          "writable": true,
          "signer": true
        },
        {
          "name": "player",
          "writable": true
        },
        {
          "name": "machine"
        },
        {
          "name": "session",
          "writable": true
        },
        {
          "name": "vault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "machine"
              }
            ]
          }
        },
        {
          "name": "mint",
          "optional": true
        },
        {
          "name": "vaultTokenAccount",
          "writable": true,
          "optional": true
        },
        {
          "name": "playerTokenAccount",
          "writable": true,
          "optional": true
        },
        {
          "name": "tokenProgram",
          "optional": true,
          "address": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
        },
        {
          "name": "associatedTokenProgram",
          "optional": true,
          "address": "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL"
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "prizeIndex",
          "type": "u8"
        }
      ]
    },
    {
      "name": "closeDraft",
      "discriminator": [
        79,
        18,
        68,
        238,
        240,
        145,
        233,
        67
      ],
      "accounts": [
        {
          "name": "creator",
          "writable": true,
          "signer": true,
          "relations": [
            "machine"
          ]
        },
        {
          "name": "machine",
          "writable": true
        },
        {
          "name": "vault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "machine"
              }
            ]
          }
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": []
    },
    {
      "name": "closeSession",
      "docs": [
        "Settles a session (refund unused credits, count revenue, record wins on L1) and closes it",
        "once every win is claimed. Settlement does not wait for claims, so a prize that cannot be",
        "paid never locks the refund, the revenue or the leftovers; unclaimed wins stay claimable",
        "and are reserved (won_qty) in the vault. A settled session with unclaimed wins stays open",
        "(price = 0); calling again after the last claim closes it."
      ],
      "discriminator": [
        68,
        114,
        178,
        140,
        222,
        38,
        248,
        211
      ],
      "accounts": [
        {
          "name": "signer",
          "writable": true,
          "signer": true
        },
        {
          "name": "player",
          "writable": true
        },
        {
          "name": "machine",
          "writable": true
        },
        {
          "name": "session",
          "docs": [
            "Closed to `player` by the handler once every win is claimed (settled earlier otherwise)."
          ],
          "writable": true
        },
        {
          "name": "vault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "machine"
              }
            ]
          }
        },
        {
          "name": "paymentMint",
          "optional": true
        },
        {
          "name": "vaultTokenAccount",
          "writable": true,
          "optional": true
        },
        {
          "name": "playerTokenAccount",
          "writable": true,
          "optional": true
        },
        {
          "name": "tokenProgram",
          "optional": true,
          "address": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
        },
        {
          "name": "associatedTokenProgram",
          "optional": true,
          "address": "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL"
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": []
    },
    {
      "name": "createMachine",
      "discriminator": [
        68,
        24,
        217,
        254,
        119,
        181,
        215,
        57
      ],
      "accounts": [
        {
          "name": "creator",
          "writable": true,
          "signer": true
        },
        {
          "name": "config",
          "docs": [
            "Writable only to bump the `machine_count` stat."
          ],
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "machine",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  109,
                  97,
                  99,
                  104,
                  105,
                  110,
                  101
                ]
              },
              {
                "kind": "account",
                "path": "creator"
              },
              {
                "kind": "arg",
                "path": "args.id"
              }
            ]
          }
        },
        {
          "name": "vault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "machine"
              }
            ]
          }
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        },
        {
          "name": "paymentMint",
          "docs": [
            "Required when args.payment_mint is not SOL: must be that classic SPL mint, without a",
            "freeze authority."
          ],
          "optional": true
        }
      ],
      "args": [
        {
          "name": "args",
          "type": {
            "defined": {
              "name": "createMachineArgs"
            }
          }
        }
      ]
    },
    {
      "name": "delegateMachineState",
      "discriminator": [
        61,
        250,
        250,
        152,
        13,
        108,
        253,
        158
      ],
      "accounts": [
        {
          "name": "payer",
          "writable": true,
          "signer": true
        },
        {
          "name": "machine"
        },
        {
          "name": "bufferMachineState",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  98,
                  117,
                  102,
                  102,
                  101,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "machineState"
              }
            ],
            "program": {
              "kind": "const",
              "value": [
                5,
                18,
                246,
                49,
                54,
                35,
                85,
                176,
                3,
                130,
                167,
                190,
                89,
                14,
                129,
                211,
                159,
                105,
                185,
                202,
                78,
                175,
                245,
                251,
                6,
                80,
                167,
                48,
                23,
                105,
                151,
                63
              ]
            }
          }
        },
        {
          "name": "delegationRecordMachineState",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  100,
                  101,
                  108,
                  101,
                  103,
                  97,
                  116,
                  105,
                  111,
                  110
                ]
              },
              {
                "kind": "account",
                "path": "machineState"
              }
            ],
            "program": {
              "kind": "account",
              "path": "delegationProgram"
            }
          }
        },
        {
          "name": "delegationMetadataMachineState",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  100,
                  101,
                  108,
                  101,
                  103,
                  97,
                  116,
                  105,
                  111,
                  110,
                  45,
                  109,
                  101,
                  116,
                  97,
                  100,
                  97,
                  116,
                  97
                ]
              },
              {
                "kind": "account",
                "path": "machineState"
              }
            ],
            "program": {
              "kind": "account",
              "path": "delegationProgram"
            }
          }
        },
        {
          "name": "machineState",
          "docs": [
            "delegation CPI)."
          ],
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  115,
                  116,
                  97,
                  116,
                  101
                ]
              },
              {
                "kind": "account",
                "path": "machine"
              }
            ]
          }
        },
        {
          "name": "ownerProgram",
          "address": "Loot8T8uiLtiL1CbafcKR1moWt85EnmFea5CWu9RyuQ"
        },
        {
          "name": "delegationProgram",
          "address": "DELeGGvXpWV2fqJUhqcF5ZSYMS4JTLjteaAMARRSaeSh"
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": []
    },
    {
      "name": "delegateSession",
      "discriminator": [
        82,
        83,
        119,
        119,
        196,
        219,
        5,
        197
      ],
      "accounts": [
        {
          "name": "payer",
          "writable": true,
          "signer": true
        },
        {
          "name": "machine"
        },
        {
          "name": "bufferSession",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  98,
                  117,
                  102,
                  102,
                  101,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "session"
              }
            ],
            "program": {
              "kind": "const",
              "value": [
                5,
                18,
                246,
                49,
                54,
                35,
                85,
                176,
                3,
                130,
                167,
                190,
                89,
                14,
                129,
                211,
                159,
                105,
                185,
                202,
                78,
                175,
                245,
                251,
                6,
                80,
                167,
                48,
                23,
                105,
                151,
                63
              ]
            }
          }
        },
        {
          "name": "delegationRecordSession",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  100,
                  101,
                  108,
                  101,
                  103,
                  97,
                  116,
                  105,
                  111,
                  110
                ]
              },
              {
                "kind": "account",
                "path": "session"
              }
            ],
            "program": {
              "kind": "account",
              "path": "delegationProgram"
            }
          }
        },
        {
          "name": "delegationMetadataSession",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  100,
                  101,
                  108,
                  101,
                  103,
                  97,
                  116,
                  105,
                  111,
                  110,
                  45,
                  109,
                  101,
                  116,
                  97,
                  100,
                  97,
                  116,
                  97
                ]
              },
              {
                "kind": "account",
                "path": "session"
              }
            ],
            "program": {
              "kind": "account",
              "path": "delegationProgram"
            }
          }
        },
        {
          "name": "session",
          "docs": [
            "player; data checked in the handler)."
          ],
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  115,
                  101,
                  115,
                  115,
                  105,
                  111,
                  110
                ]
              },
              {
                "kind": "account",
                "path": "machine"
              },
              {
                "kind": "account",
                "path": "payer"
              },
              {
                "kind": "arg",
                "path": "nonce"
              }
            ]
          }
        },
        {
          "name": "ownerProgram",
          "address": "Loot8T8uiLtiL1CbafcKR1moWt85EnmFea5CWu9RyuQ"
        },
        {
          "name": "delegationProgram",
          "address": "DELeGGvXpWV2fqJUhqcF5ZSYMS4JTLjteaAMARRSaeSh"
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "nonce",
          "type": "u64"
        }
      ]
    },
    {
      "name": "endMachine",
      "discriminator": [
        152,
        68,
        141,
        241,
        71,
        219,
        224,
        133
      ],
      "accounts": [
        {
          "name": "signer",
          "writable": true,
          "signer": true
        },
        {
          "name": "machine"
        },
        {
          "name": "machineState",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  115,
                  116,
                  97,
                  116,
                  101
                ]
              },
              {
                "kind": "account",
                "path": "machine"
              }
            ]
          }
        },
        {
          "name": "magicProgram",
          "address": "Magic11111111111111111111111111111111111111"
        },
        {
          "name": "magicContext",
          "writable": true,
          "address": "MagicContext1111111111111111111111111111111"
        }
      ],
      "args": []
    },
    {
      "name": "faucet",
      "discriminator": [
        0,
        98,
        59,
        30,
        144,
        142,
        113,
        12
      ],
      "accounts": [
        {
          "name": "user",
          "writable": true,
          "signer": true
        },
        {
          "name": "faucetMint",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  116,
                  117,
                  115,
                  100,
                  99
                ]
              }
            ]
          }
        },
        {
          "name": "userTokenAccount",
          "writable": true
        },
        {
          "name": "tokenProgram",
          "address": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
        },
        {
          "name": "associatedTokenProgram",
          "address": "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL"
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "amount",
          "type": "u64"
        }
      ]
    },
    {
      "name": "faucetInit",
      "discriminator": [
        173,
        224,
        65,
        245,
        245,
        242,
        146,
        231
      ],
      "accounts": [
        {
          "name": "admin",
          "writable": true,
          "signer": true,
          "relations": [
            "config"
          ]
        },
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "faucetMint",
          "docs": [
            "the handler."
          ],
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  116,
                  117,
                  115,
                  100,
                  99
                ]
              }
            ]
          }
        },
        {
          "name": "tokenProgram",
          "address": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": []
    },
    {
      "name": "finish",
      "discriminator": [
        67,
        74,
        170,
        132,
        125,
        233,
        182,
        37
      ],
      "accounts": [
        {
          "name": "signer",
          "writable": true,
          "signer": true
        },
        {
          "name": "session",
          "writable": true
        },
        {
          "name": "magicProgram",
          "address": "Magic11111111111111111111111111111111111111"
        },
        {
          "name": "magicContext",
          "writable": true,
          "address": "MagicContext1111111111111111111111111111111"
        }
      ],
      "args": []
    },
    {
      "name": "fundPrize",
      "discriminator": [
        243,
        117,
        119,
        184,
        213,
        156,
        93,
        153
      ],
      "accounts": [
        {
          "name": "creator",
          "writable": true,
          "signer": true,
          "relations": [
            "machine"
          ]
        },
        {
          "name": "machine",
          "writable": true
        },
        {
          "name": "vault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "machine"
              }
            ]
          }
        },
        {
          "name": "mint",
          "optional": true
        },
        {
          "name": "creatorTokenAccount",
          "writable": true,
          "optional": true
        },
        {
          "name": "vaultTokenAccount",
          "writable": true,
          "optional": true
        },
        {
          "name": "tokenProgram",
          "optional": true,
          "address": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "index",
          "type": "u8"
        },
        {
          "name": "qty",
          "type": "u16"
        }
      ]
    },
    {
      "name": "goLive",
      "discriminator": [
        126,
        98,
        10,
        43,
        92,
        184,
        85,
        248
      ],
      "accounts": [
        {
          "name": "creator",
          "writable": true,
          "signer": true,
          "relations": [
            "machine"
          ]
        },
        {
          "name": "machine",
          "writable": true
        },
        {
          "name": "machineState",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  115,
                  116,
                  97,
                  116,
                  101
                ]
              },
              {
                "kind": "account",
                "path": "machine"
              }
            ]
          }
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": []
    },
    {
      "name": "initConfig",
      "discriminator": [
        23,
        235,
        115,
        232,
        168,
        96,
        1,
        231
      ],
      "accounts": [
        {
          "name": "admin",
          "writable": true,
          "signer": true
        },
        {
          "name": "config",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "feeBps",
          "type": "u16"
        },
        {
          "name": "treasury",
          "type": "pubkey"
        },
        {
          "name": "defaultValidator",
          "type": "pubkey"
        }
      ]
    },
    {
      "name": "processUndelegation",
      "discriminator": [
        196,
        28,
        41,
        206,
        48,
        37,
        51,
        167
      ],
      "accounts": [
        {
          "name": "baseAccount",
          "writable": true
        },
        {
          "name": "buffer",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  117,
                  110,
                  100,
                  101,
                  108,
                  101,
                  103,
                  97,
                  116,
                  101,
                  45,
                  98,
                  117,
                  102,
                  102,
                  101,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "baseAccount"
              }
            ],
            "program": {
              "kind": "const",
              "value": [
                181,
                183,
                0,
                225,
                242,
                87,
                58,
                192,
                204,
                6,
                34,
                1,
                52,
                74,
                207,
                151,
                184,
                53,
                6,
                235,
                140,
                229,
                25,
                152,
                204,
                98,
                126,
                24,
                147,
                128,
                167,
                62
              ]
            }
          }
        },
        {
          "name": "payer",
          "writable": true
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "accountSeeds",
          "type": {
            "vec": "bytes"
          }
        }
      ]
    },
    {
      "name": "pull",
      "discriminator": [
        78,
        119,
        161,
        115,
        9,
        167,
        75,
        125
      ],
      "accounts": [
        {
          "name": "signer",
          "writable": true,
          "signer": true
        },
        {
          "name": "machine"
        },
        {
          "name": "machineState",
          "writable": true
        },
        {
          "name": "session",
          "writable": true
        },
        {
          "name": "oracleQueue",
          "writable": true,
          "address": "5hBR571xnXppuCPveTrctfTU7tJLSN94nq7kv7FRK5Tc"
        },
        {
          "name": "programIdentity",
          "address": "ABTiM8AiDoT7LCHTvppxbeZApF5vTQ6FtVsndjCV9UAh"
        },
        {
          "name": "slotHashes",
          "address": "SysvarS1otHashes111111111111111111111111111"
        },
        {
          "name": "vrfProgram",
          "address": "Vrf1RNUjXmQGjmQrQLvJHs9SNkvDJEsRVFPkfSQUwGz"
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "count",
          "type": "u8"
        },
        {
          "name": "clientSeed",
          "type": {
            "array": [
              "u8",
              32
            ]
          }
        }
      ]
    },
    {
      "name": "removePrize",
      "discriminator": [
        254,
        86,
        163,
        155,
        13,
        184,
        84,
        106
      ],
      "accounts": [
        {
          "name": "creator",
          "signer": true,
          "relations": [
            "machine"
          ]
        },
        {
          "name": "machine",
          "writable": true
        }
      ],
      "args": [
        {
          "name": "index",
          "type": "u8"
        }
      ]
    },
    {
      "name": "resolve",
      "docs": [
        "VRF callback. Never returns Err for stale/duplicate deliveries (the oracle would retry)."
      ],
      "discriminator": [
        246,
        150,
        236,
        206,
        108,
        63,
        58,
        10
      ],
      "accounts": [
        {
          "name": "vrfProgramIdentity",
          "signer": true,
          "address": "8bjs5sNKnvAFhPN3Tn5PNiYoJQMavW8ovYfXz9xNn3r6"
        },
        {
          "name": "machine"
        },
        {
          "name": "machineState",
          "writable": true
        },
        {
          "name": "session",
          "writable": true
        }
      ],
      "args": [
        {
          "name": "randomness",
          "type": {
            "array": [
              "u8",
              32
            ]
          }
        },
        {
          "name": "requestId",
          "type": "u64"
        }
      ]
    },
    {
      "name": "unfundPrize",
      "discriminator": [
        189,
        198,
        169,
        147,
        161,
        199,
        254,
        21
      ],
      "accounts": [
        {
          "name": "creator",
          "writable": true,
          "signer": true,
          "relations": [
            "machine"
          ]
        },
        {
          "name": "machine",
          "writable": true
        },
        {
          "name": "vault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "machine"
              }
            ]
          }
        },
        {
          "name": "mint",
          "optional": true
        },
        {
          "name": "creatorTokenAccount",
          "writable": true,
          "optional": true
        },
        {
          "name": "vaultTokenAccount",
          "writable": true,
          "optional": true
        },
        {
          "name": "tokenProgram",
          "optional": true,
          "address": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "index",
          "type": "u8"
        },
        {
          "name": "qty",
          "type": "u16"
        }
      ]
    },
    {
      "name": "updateConfig",
      "discriminator": [
        29,
        158,
        252,
        191,
        10,
        83,
        219,
        99
      ],
      "accounts": [
        {
          "name": "admin",
          "signer": true,
          "relations": [
            "config"
          ]
        },
        {
          "name": "config",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        }
      ],
      "args": [
        {
          "name": "feeBps",
          "type": {
            "option": "u16"
          }
        },
        {
          "name": "treasury",
          "type": {
            "option": "pubkey"
          }
        },
        {
          "name": "defaultValidator",
          "type": {
            "option": "pubkey"
          }
        },
        {
          "name": "newAdmin",
          "type": {
            "option": "pubkey"
          }
        }
      ]
    },
    {
      "name": "withdrawLeftover",
      "discriminator": [
        20,
        198,
        202,
        237,
        235,
        243,
        183,
        66
      ],
      "accounts": [
        {
          "name": "creator",
          "writable": true,
          "signer": true,
          "relations": [
            "machine"
          ]
        },
        {
          "name": "machine",
          "writable": true
        },
        {
          "name": "machineState",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  115,
                  116,
                  97,
                  116,
                  101
                ]
              },
              {
                "kind": "account",
                "path": "machine"
              }
            ]
          }
        },
        {
          "name": "vault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "machine"
              }
            ]
          }
        },
        {
          "name": "mint",
          "optional": true
        },
        {
          "name": "vaultTokenAccount",
          "writable": true,
          "optional": true
        },
        {
          "name": "creatorTokenAccount",
          "writable": true,
          "optional": true
        },
        {
          "name": "tokenProgram",
          "optional": true,
          "address": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
        },
        {
          "name": "associatedTokenProgram",
          "optional": true,
          "address": "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL"
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "prizeIndex",
          "type": "u8"
        }
      ]
    },
    {
      "name": "withdrawRevenue",
      "discriminator": [
        58,
        241,
        152,
        184,
        104,
        150,
        169,
        119
      ],
      "accounts": [
        {
          "name": "creator",
          "writable": true,
          "signer": true,
          "relations": [
            "machine"
          ]
        },
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "machine",
          "writable": true
        },
        {
          "name": "vault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "machine"
              }
            ]
          }
        },
        {
          "name": "treasury",
          "writable": true
        },
        {
          "name": "paymentMint",
          "optional": true
        },
        {
          "name": "vaultTokenAccount",
          "writable": true,
          "optional": true
        },
        {
          "name": "creatorTokenAccount",
          "writable": true,
          "optional": true
        },
        {
          "name": "treasuryTokenAccount",
          "writable": true,
          "optional": true
        },
        {
          "name": "tokenProgram",
          "optional": true,
          "address": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
        },
        {
          "name": "associatedTokenProgram",
          "optional": true,
          "address": "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL"
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": []
    }
  ],
  "accounts": [
    {
      "name": "config",
      "discriminator": [
        155,
        12,
        170,
        224,
        30,
        250,
        204,
        130
      ]
    },
    {
      "name": "machine",
      "discriminator": [
        25,
        102,
        22,
        13,
        58,
        243,
        138,
        79
      ]
    },
    {
      "name": "machineState",
      "discriminator": [
        124,
        163,
        249,
        122,
        179,
        186,
        143,
        243
      ]
    },
    {
      "name": "session",
      "discriminator": [
        243,
        81,
        72,
        115,
        214,
        188,
        72,
        144
      ]
    }
  ],
  "events": [
    {
      "name": "bought",
      "discriminator": [
        193,
        56,
        215,
        24,
        156,
        76,
        42,
        104
      ]
    },
    {
      "name": "machineCreated",
      "discriminator": [
        159,
        82,
        7,
        32,
        232,
        69,
        34,
        213
      ]
    },
    {
      "name": "machineLive",
      "discriminator": [
        21,
        241,
        46,
        60,
        160,
        215,
        144,
        61
      ]
    },
    {
      "name": "prizeClaimed",
      "discriminator": [
        213,
        150,
        192,
        76,
        199,
        33,
        212,
        38
      ]
    },
    {
      "name": "revenueWithdrawn",
      "discriminator": [
        218,
        28,
        88,
        7,
        95,
        50,
        36,
        103
      ]
    },
    {
      "name": "sessionClosed",
      "discriminator": [
        57,
        237,
        11,
        243,
        194,
        34,
        120,
        27
      ]
    }
  ],
  "errors": [
    {
      "code": 6000,
      "name": "invalidArgs",
      "msg": "Invalid arguments"
    },
    {
      "code": 6001,
      "name": "unauthorized",
      "msg": "Unauthorized"
    },
    {
      "code": 6002,
      "name": "notDraft",
      "msg": "Machine is not a draft"
    },
    {
      "code": 6003,
      "name": "notLive",
      "msg": "Machine is not live"
    },
    {
      "code": 6004,
      "name": "machineEnded",
      "msg": "Machine has ended"
    },
    {
      "code": 6005,
      "name": "notEnded",
      "msg": "Machine has not ended yet (not sold out and end date not reached)"
    },
    {
      "code": 6006,
      "name": "tooManyPrizes",
      "msg": "Too many prizes"
    },
    {
      "code": 6007,
      "name": "oddsOverflow",
      "msg": "Fixed odds exceed 10000 bps (or sum to zero)"
    },
    {
      "code": 6008,
      "name": "prizeNotFunded",
      "msg": "Prize is not fully funded"
    },
    {
      "code": 6009,
      "name": "fundingExceeded",
      "msg": "Funding exceeds the prize quantity"
    },
    {
      "code": 6010,
      "name": "invalidMint",
      "msg": "Invalid mint"
    },
    {
      "code": 6011,
      "name": "missingAccount",
      "msg": "A required optional account is missing"
    },
    {
      "code": 6012,
      "name": "soldOut",
      "msg": "Machine is sold out"
    },
    {
      "code": 6013,
      "name": "pullPending",
      "msg": "A pull is already pending"
    },
    {
      "code": 6014,
      "name": "notEnoughCredits",
      "msg": "Not enough credits"
    },
    {
      "code": 6015,
      "name": "tooManyPulls",
      "msg": "Too many pulls in one request"
    },
    {
      "code": 6016,
      "name": "nothingToClaim",
      "msg": "Nothing to claim"
    },
    {
      "code": 6017,
      "name": "unclaimedPrizes",
      "msg": "Session still has unclaimed prizes"
    },
    {
      "code": 6018,
      "name": "nothingToWithdraw",
      "msg": "Nothing to withdraw"
    },
    {
      "code": 6019,
      "name": "mathOverflow",
      "msg": "Math overflow"
    },
    {
      "code": 6020,
      "name": "sessionNotExpired",
      "msg": "Session has not expired"
    },
    {
      "code": 6021,
      "name": "stillDelegated",
      "msg": "Account is still delegated"
    },
    {
      "code": 6022,
      "name": "feeTooHigh",
      "msg": "Fee too high"
    },
    {
      "code": 6023,
      "name": "sessionsOpen",
      "msg": "Sessions are still open (close them first; anyone can after expiry)"
    },
    {
      "code": 6024,
      "name": "freezeAuthority",
      "msg": "Mint has a freeze authority (only none, or the Metaplex edition for NFT prizes)"
    }
  ],
  "types": [
    {
      "name": "bought",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "machine",
            "type": "pubkey"
          },
          {
            "name": "session",
            "type": "pubkey"
          },
          {
            "name": "player",
            "type": "pubkey"
          },
          {
            "name": "credits",
            "type": "u8"
          },
          {
            "name": "amount",
            "type": "u64"
          }
        ]
      }
    },
    {
      "name": "config",
      "docs": [
        "seeds [\"config\"]"
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "admin",
            "type": "pubkey"
          },
          {
            "name": "treasury",
            "type": "pubkey"
          },
          {
            "name": "feeBps",
            "type": "u16"
          },
          {
            "name": "defaultValidator",
            "type": "pubkey"
          },
          {
            "name": "machineCount",
            "docs": [
              "stats only"
            ],
            "type": "u64"
          },
          {
            "name": "bump",
            "type": "u8"
          }
        ]
      }
    },
    {
      "name": "createMachineArgs",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "id",
            "type": "u64"
          },
          {
            "name": "kind",
            "type": "u8"
          },
          {
            "name": "oddsMode",
            "type": "u8"
          },
          {
            "name": "gripBps",
            "type": "u16"
          },
          {
            "name": "paymentMint",
            "type": "pubkey"
          },
          {
            "name": "price",
            "type": "u64"
          },
          {
            "name": "endsAt",
            "type": "i64"
          },
          {
            "name": "name",
            "type": "string"
          },
          {
            "name": "uri",
            "type": "string"
          },
          {
            "name": "style",
            "type": {
              "array": [
                "u8",
                64
              ]
            }
          }
        ]
      }
    },
    {
      "name": "machine",
      "docs": [
        "seeds [\"machine\", creator, id.to_le_bytes()] — L1 only, NEVER delegated"
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "creator",
            "type": "pubkey"
          },
          {
            "name": "id",
            "type": "u64"
          },
          {
            "name": "kind",
            "type": "u8"
          },
          {
            "name": "oddsMode",
            "type": "u8"
          },
          {
            "name": "gripBps",
            "docs": [
              "CLAW+BOX catch chance (1..=10000); GACHA/FIXED forced to 10000"
            ],
            "type": "u16"
          },
          {
            "name": "paymentMint",
            "docs": [
              "Pubkey::default() = SOL"
            ],
            "type": "pubkey"
          },
          {
            "name": "price",
            "docs": [
              "per pull, payment-mint base units"
            ],
            "type": "u64"
          },
          {
            "name": "feeBps",
            "docs": [
              "snapshot of config.fee_bps at creation"
            ],
            "type": "u16"
          },
          {
            "name": "status",
            "type": "u8"
          },
          {
            "name": "createdAt",
            "type": "i64"
          },
          {
            "name": "liveAt",
            "type": "i64"
          },
          {
            "name": "endsAt",
            "docs": [
              "0 = no end date"
            ],
            "type": "i64"
          },
          {
            "name": "validator",
            "docs": [
              "ER validator MachineState and Sessions are delegated to"
            ],
            "type": "pubkey"
          },
          {
            "name": "name",
            "type": "string"
          },
          {
            "name": "uri",
            "docs": [
              "optional off-chain metadata (cover image etc.), may be \"\""
            ],
            "type": "string"
          },
          {
            "name": "style",
            "docs": [
              "opaque, see INTERFACE.md §5 style codec"
            ],
            "type": {
              "array": [
                "u8",
                64
              ]
            }
          },
          {
            "name": "prizes",
            "type": {
              "vec": {
                "defined": {
                  "name": "prize"
                }
              }
            }
          },
          {
            "name": "revenueSettled",
            "docs": [
              "gross payment units earned by resolved pulls (settled at close_session)"
            ],
            "type": "u64"
          },
          {
            "name": "revenueWithdrawn",
            "docs": [
              "gross units already split creator/treasury"
            ],
            "type": "u64"
          },
          {
            "name": "pullsSettled",
            "type": "u64"
          },
          {
            "name": "sessionsOpen",
            "docs": [
              "sessions bought and not yet settled by close_session"
            ],
            "type": "u32"
          },
          {
            "name": "bump",
            "type": "u8"
          },
          {
            "name": "vaultBump",
            "type": "u8"
          },
          {
            "name": "wonQty",
            "docs": [
              "per prize: wins recorded on L1 by close_session (settled sessions). L1 source of truth",
              "for leftovers: withdraw_leftover pays at most total_qty - won_qty[i]."
            ],
            "type": {
              "array": [
                "u16",
                32
              ]
            }
          },
          {
            "name": "sessionSeq",
            "docs": [
              "sessions ever bought; seeds Session.request_id (see REQUEST_ID_SHIFT)"
            ],
            "type": "u64"
          }
        ]
      }
    },
    {
      "name": "machineCreated",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "machine",
            "type": "pubkey"
          },
          {
            "name": "creator",
            "type": "pubkey"
          },
          {
            "name": "kind",
            "type": "u8"
          }
        ]
      }
    },
    {
      "name": "machineLive",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "machine",
            "type": "pubkey"
          }
        ]
      }
    },
    {
      "name": "machineState",
      "docs": [
        "seeds [\"state\", machine] — created at go_live, DELEGATED to machine.validator while LIVE"
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "machine",
            "type": "pubkey"
          },
          {
            "name": "remaining",
            "docs": [
              "index-aligned with machine.prizes"
            ],
            "type": {
              "array": [
                "u16",
                32
              ]
            }
          },
          {
            "name": "totalPulls",
            "type": "u64"
          },
          {
            "name": "totalWins",
            "type": "u64"
          },
          {
            "name": "recent",
            "docs": [
              "ring buffer"
            ],
            "type": {
              "array": [
                {
                  "defined": {
                    "name": "recentPull"
                  }
                },
                16
              ]
            }
          },
          {
            "name": "recentHead",
            "docs": [
              "next write index"
            ],
            "type": "u8"
          },
          {
            "name": "soldOut",
            "type": "bool"
          },
          {
            "name": "bump",
            "type": "u8"
          }
        ]
      }
    },
    {
      "name": "prize",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "kind",
            "docs": [
              "0 SOL, 1 TOKEN"
            ],
            "type": "u8"
          },
          {
            "name": "mint",
            "docs": [
              "Pubkey::default() for SOL"
            ],
            "type": "pubkey"
          },
          {
            "name": "amount",
            "docs": [
              "base units paid per win (lamports for SOL)"
            ],
            "type": "u64"
          },
          {
            "name": "totalQty",
            "docs": [
              "number of wins this prize can pay"
            ],
            "type": "u16"
          },
          {
            "name": "fundedQty",
            "docs": [
              "deposited so far (== total_qty required for go_live)"
            ],
            "type": "u16"
          },
          {
            "name": "rarity",
            "type": "u8"
          },
          {
            "name": "oddsBps",
            "docs": [
              "FIXED mode only; ignored in BOX"
            ],
            "type": "u16"
          },
          {
            "name": "value",
            "docs": [
              "creator-declared value of ONE win in payment-mint base units (EV/RTP display)"
            ],
            "type": "u64"
          }
        ]
      }
    },
    {
      "name": "prizeArgs",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "kind",
            "type": "u8"
          },
          {
            "name": "mint",
            "type": "pubkey"
          },
          {
            "name": "amount",
            "type": "u64"
          },
          {
            "name": "qty",
            "type": "u16"
          },
          {
            "name": "rarity",
            "type": "u8"
          },
          {
            "name": "oddsBps",
            "type": "u16"
          },
          {
            "name": "value",
            "type": "u64"
          }
        ]
      }
    },
    {
      "name": "prizeClaimed",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "machine",
            "type": "pubkey"
          },
          {
            "name": "session",
            "type": "pubkey"
          },
          {
            "name": "player",
            "type": "pubkey"
          },
          {
            "name": "prizeIndex",
            "type": "u8"
          },
          {
            "name": "count",
            "type": "u8"
          },
          {
            "name": "amount",
            "type": "u64"
          }
        ]
      }
    },
    {
      "name": "recentPull",
      "docs": [
        "prize 255 = lose"
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "player",
            "type": "pubkey"
          },
          {
            "name": "prize",
            "type": "u8"
          },
          {
            "name": "ts",
            "type": "i64"
          }
        ]
      }
    },
    {
      "name": "revenueWithdrawn",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "machine",
            "type": "pubkey"
          },
          {
            "name": "creatorAmount",
            "type": "u64"
          },
          {
            "name": "feeAmount",
            "type": "u64"
          }
        ]
      }
    },
    {
      "name": "session",
      "docs": [
        "seeds [\"session\", machine, player, nonce.to_le_bytes()] — created by buy, DELEGATED for",
        "pulls, back on L1 for claim"
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "machine",
            "type": "pubkey"
          },
          {
            "name": "player",
            "type": "pubkey"
          },
          {
            "name": "pullAuthority",
            "docs": [
              "browser burner key allowed to sign ER pulls (player may also sign)"
            ],
            "type": "pubkey"
          },
          {
            "name": "nonce",
            "type": "u64"
          },
          {
            "name": "price",
            "docs": [
              "snapshot of machine.price; set to 0 once close_session has settled the session",
              "(refund paid, revenue counted) while some wins are still unclaimed"
            ],
            "type": "u64"
          },
          {
            "name": "credits",
            "docs": [
              "bought pulls (1..=30)"
            ],
            "type": "u8"
          },
          {
            "name": "used",
            "docs": [
              "resolved (consumed) pulls"
            ],
            "type": "u8"
          },
          {
            "name": "pending",
            "docs": [
              "pulls awaiting the VRF callback"
            ],
            "type": "u8"
          },
          {
            "name": "requestId",
            "docs": [
              "(machine.session_seq << 16) at buy, +1 on every pull request; passed as callback_args"
            ],
            "type": "u64"
          },
          {
            "name": "results",
            "docs": [
              "results[0..used]: prize index or 255 (lose)"
            ],
            "type": {
              "array": [
                "u8",
                30
              ]
            }
          },
          {
            "name": "claimedMask",
            "docs": [
              "bit k set = results[k] already paid"
            ],
            "type": "u32"
          },
          {
            "name": "createdAt",
            "type": "i64"
          },
          {
            "name": "expiresAt",
            "docs": [
              "created_at + SESSION_TTL"
            ],
            "type": "i64"
          },
          {
            "name": "bump",
            "type": "u8"
          }
        ]
      }
    },
    {
      "name": "sessionClosed",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "machine",
            "type": "pubkey"
          },
          {
            "name": "session",
            "type": "pubkey"
          },
          {
            "name": "used",
            "type": "u8"
          },
          {
            "name": "refund",
            "type": "u64"
          }
        ]
      }
    }
  ]
};
