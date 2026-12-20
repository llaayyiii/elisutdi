// Generated from contracts/out/FeeSchedule.sol/FeeSchedule.json by scripts/export-abi.ts — do not edit.
export const feeScheduleAbi = [
  {
    "type": "constructor",
    "inputs": [
      {
        "name": "anchor_",
        "type": "address",
        "internalType": "contract AcademicAnchor"
      }
    ],
    "stateMutability": "nonpayable"
  },
  {
    "type": "function",
    "name": "DENDA",
    "inputs": [],
    "outputs": [
      {
        "name": "",
        "type": "uint8",
        "internalType": "uint8"
      }
    ],
    "stateMutability": "view"
  },
  {
    "type": "function",
    "name": "KKN",
    "inputs": [],
    "outputs": [
      {
        "name": "",
        "type": "uint8",
        "internalType": "uint8"
      }
    ],
    "stateMutability": "view"
  },
  {
    "type": "function",
    "name": "LAINNYA",
    "inputs": [],
    "outputs": [
      {
        "name": "",
        "type": "uint8",
        "internalType": "uint8"
      }
    ],
    "stateMutability": "view"
  },
  {
    "type": "function",
    "name": "SPI_IPI",
    "inputs": [],
    "outputs": [
      {
        "name": "",
        "type": "uint8",
        "internalType": "uint8"
      }
    ],
    "stateMutability": "view"
  },
  {
    "type": "function",
    "name": "UKT",
    "inputs": [],
    "outputs": [
      {
        "name": "",
        "type": "uint8",
        "internalType": "uint8"
      }
    ],
    "stateMutability": "view"
  },
  {
    "type": "function",
    "name": "WISUDA",
    "inputs": [],
    "outputs": [
      {
        "name": "",
        "type": "uint8",
        "internalType": "uint8"
      }
    ],
    "stateMutability": "view"
  },
  {
    "type": "function",
    "name": "anchor",
    "inputs": [],
    "outputs": [
      {
        "name": "",
        "type": "address",
        "internalType": "contract AcademicAnchor"
      }
    ],
    "stateMutability": "view"
  },
  {
    "type": "function",
    "name": "current",
    "inputs": [
      {
        "name": "programId",
        "type": "bytes32",
        "internalType": "bytes32"
      },
      {
        "name": "academicYear",
        "type": "uint16",
        "internalType": "uint16"
      },
      {
        "name": "feeType",
        "type": "uint8",
        "internalType": "uint8"
      },
      {
        "name": "golongan",
        "type": "uint8",
        "internalType": "uint8"
      }
    ],
    "outputs": [
      {
        "name": "version",
        "type": "tuple",
        "internalType": "struct FeeSchedule.Version",
        "components": [
          {
            "name": "amount",
            "type": "uint256",
            "internalType": "uint256"
          },
          {
            "name": "effectiveFrom",
            "type": "uint64",
            "internalType": "uint64"
          },
          {
            "name": "publishedAt",
            "type": "uint64",
            "internalType": "uint64"
          },
          {
            "name": "publisher",
            "type": "address",
            "internalType": "address"
          },
          {
            "name": "reasonHash",
            "type": "bytes32",
            "internalType": "bytes32"
          }
        ]
      },
      {
        "name": "found",
        "type": "bool",
        "internalType": "bool"
      }
    ],
    "stateMutability": "view"
  },
  {
    "type": "function",
    "name": "effectiveAt",
    "inputs": [
      {
        "name": "programId",
        "type": "bytes32",
        "internalType": "bytes32"
      },
      {
        "name": "academicYear",
        "type": "uint16",
        "internalType": "uint16"
      },
      {
        "name": "feeType",
        "type": "uint8",
        "internalType": "uint8"
      },
      {
        "name": "golongan",
        "type": "uint8",
        "internalType": "uint8"
      },
      {
        "name": "at",
        "type": "uint64",
        "internalType": "uint64"
      }
    ],
    "outputs": [
      {
        "name": "version",
        "type": "tuple",
        "internalType": "struct FeeSchedule.Version",
        "components": [
          {
            "name": "amount",
            "type": "uint256",
            "internalType": "uint256"
          },
          {
            "name": "effectiveFrom",
            "type": "uint64",
            "internalType": "uint64"
          },
          {
            "name": "publishedAt",
            "type": "uint64",
            "internalType": "uint64"
          },
          {
            "name": "publisher",
            "type": "address",
            "internalType": "address"
          },
          {
            "name": "reasonHash",
            "type": "bytes32",
            "internalType": "bytes32"
          }
        ]
      },
      {
        "name": "found",
        "type": "bool",
        "internalType": "bool"
      }
    ],
    "stateMutability": "view"
  },
  {
    "type": "function",
    "name": "history",
    "inputs": [
      {
        "name": "programId",
        "type": "bytes32",
        "internalType": "bytes32"
      },
      {
        "name": "academicYear",
        "type": "uint16",
        "internalType": "uint16"
      },
      {
        "name": "feeType",
        "type": "uint8",
        "internalType": "uint8"
      },
      {
        "name": "golongan",
        "type": "uint8",
        "internalType": "uint8"
      }
    ],
    "outputs": [
      {
        "name": "",
        "type": "tuple[]",
        "internalType": "struct FeeSchedule.Version[]",
        "components": [
          {
            "name": "amount",
            "type": "uint256",
            "internalType": "uint256"
          },
          {
            "name": "effectiveFrom",
            "type": "uint64",
            "internalType": "uint64"
          },
          {
            "name": "publishedAt",
            "type": "uint64",
            "internalType": "uint64"
          },
          {
            "name": "publisher",
            "type": "address",
            "internalType": "address"
          },
          {
            "name": "reasonHash",
            "type": "bytes32",
            "internalType": "bytes32"
          }
        ]
      }
    ],
    "stateMutability": "view"
  },
  {
    "type": "function",
    "name": "latest",
    "inputs": [
      {
        "name": "programId",
        "type": "bytes32",
        "internalType": "bytes32"
      },
      {
        "name": "academicYear",
        "type": "uint16",
        "internalType": "uint16"
      },
      {
        "name": "feeType",
        "type": "uint8",
        "internalType": "uint8"
      },
      {
        "name": "golongan",
        "type": "uint8",
        "internalType": "uint8"
      }
    ],
    "outputs": [
      {
        "name": "version",
        "type": "tuple",
        "internalType": "struct FeeSchedule.Version",
        "components": [
          {
            "name": "amount",
            "type": "uint256",
            "internalType": "uint256"
          },
          {
            "name": "effectiveFrom",
            "type": "uint64",
            "internalType": "uint64"
          },
          {
            "name": "publishedAt",
            "type": "uint64",
            "internalType": "uint64"
          },
          {
            "name": "publisher",
            "type": "address",
            "internalType": "address"
          },
          {
            "name": "reasonHash",
            "type": "bytes32",
            "internalType": "bytes32"
          }
        ]
      },
      {
        "name": "found",
        "type": "bool",
        "internalType": "bool"
      }
    ],
    "stateMutability": "view"
  },
  {
    "type": "function",
    "name": "publish",
    "inputs": [
      {
        "name": "programId",
        "type": "bytes32",
        "internalType": "bytes32"
      },
      {
        "name": "academicYear",
        "type": "uint16",
        "internalType": "uint16"
      },
      {
        "name": "feeType",
        "type": "uint8",
        "internalType": "uint8"
      },
      {
        "name": "golongan",
        "type": "uint8",
        "internalType": "uint8"
      },
      {
        "name": "amount",
        "type": "uint256",
        "internalType": "uint256"
      },
      {
        "name": "effectiveFrom",
        "type": "uint64",
        "internalType": "uint64"
      },
      {
        "name": "reasonHash",
        "type": "bytes32",
        "internalType": "bytes32"
      }
    ],
    "outputs": [],
    "stateMutability": "nonpayable"
  },
  {
    "type": "function",
    "name": "tariffs",
    "inputs": [
      {
        "name": "programId",
        "type": "bytes32",
        "internalType": "bytes32"
      }
    ],
    "outputs": [
      {
        "name": "",
        "type": "tuple[]",
        "internalType": "struct FeeSchedule.TariffKey[]",
        "components": [
          {
            "name": "academicYear",
            "type": "uint16",
            "internalType": "uint16"
          },
          {
            "name": "feeType",
            "type": "uint8",
            "internalType": "uint8"
          },
          {
            "name": "golongan",
            "type": "uint8",
            "internalType": "uint8"
          }
        ]
      }
    ],
    "stateMutability": "view"
  },
  {
    "type": "function",
    "name": "versionCount",
    "inputs": [
      {
        "name": "programId",
        "type": "bytes32",
        "internalType": "bytes32"
      },
      {
        "name": "academicYear",
        "type": "uint16",
        "internalType": "uint16"
      },
      {
        "name": "feeType",
        "type": "uint8",
        "internalType": "uint8"
      },
      {
        "name": "golongan",
        "type": "uint8",
        "internalType": "uint8"
      }
    ],
    "outputs": [
      {
        "name": "",
        "type": "uint256",
        "internalType": "uint256"
      }
    ],
    "stateMutability": "view"
  },
  {
    "type": "event",
    "name": "TariffPublished",
    "inputs": [
      {
        "name": "programId",
        "type": "bytes32",
        "indexed": true,
        "internalType": "bytes32"
      },
      {
        "name": "academicYear",
        "type": "uint16",
        "indexed": true,
        "internalType": "uint16"
      },
      {
        "name": "feeType",
        "type": "uint8",
        "indexed": true,
        "internalType": "uint8"
      },
      {
        "name": "golongan",
        "type": "uint8",
        "indexed": false,
        "internalType": "uint8"
      },
      {
        "name": "amount",
        "type": "uint256",
        "indexed": false,
        "internalType": "uint256"
      },
      {
        "name": "effectiveFrom",
        "type": "uint64",
        "indexed": false,
        "internalType": "uint64"
      },
      {
        "name": "reasonHash",
        "type": "bytes32",
        "indexed": false,
        "internalType": "bytes32"
      },
      {
        "name": "version",
        "type": "uint256",
        "indexed": false,
        "internalType": "uint256"
      }
    ],
    "anonymous": false
  },
  {
    "type": "error",
    "name": "AnchorPaused",
    "inputs": []
  },
  {
    "type": "error",
    "name": "BadAcademicYear",
    "inputs": []
  },
  {
    "type": "error",
    "name": "BadEffectiveFrom",
    "inputs": []
  },
  {
    "type": "error",
    "name": "BadFeeType",
    "inputs": []
  },
  {
    "type": "error",
    "name": "NoChange",
    "inputs": []
  },
  {
    "type": "error",
    "name": "NotProgramIssuer",
    "inputs": []
  },
  {
    "type": "error",
    "name": "ReasonRequired",
    "inputs": []
  }
] as const
